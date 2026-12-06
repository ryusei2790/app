/**
 * @file scripts/receipt-eval/run.ts
 * @description レシート読み取りの評価を1回まわす（mywork#1680 KP3）。手元の評価フォルダの写真を、アプリと同じ読み取り
 *   （lib/receipt/parser.ts の readReceipt：30秒で打ち切り・1回だけ再試行）で読み、本人の正解と比べて数える。
 *
 * 評価フォルダ（既定 ~/.local/share/kakebo-receipt-eval。**リポの中には置かない**。このリポは公開なので写真・正解を入れない）:
 *   photos/<名前>.jpg|.jpeg|.png|.webp|.heic   本人のレシートの写真
 *   answers/<名前>.json                        正解（{ "merchant", "date", "total", "itemCount" }。どれも省略可）
 *   results/                                   ここに結果の CSV と要約の JSON を書く（中身は採点の印だけ）
 *
 * 写真はアプリと同じ形にそろえてから読む: macOS の sips で長辺 1,568px・JPEG 品質80（ブラウザの縮小と同じ値。HEIC もここで JPEG になる）。
 * 縮小した写しは一時フォルダに作り、終わったら消す。写真・読み取った中身は画面・ログに出さない（出すのは件数と割合だけ）。
 *
 * 使い方（procedures.md にも同じもの）:
 *   RECEIPT_PARSER=mock node_modules/.bin/tsx --tsconfig tsconfig.json scripts/receipt-eval/run.ts [評価フォルダ] [--limit N] [--dry-run]
 *   本物の AI（RECEIPT_PARSER=anthropic・openrouter）で読むときは --yes を付ける（1枚あたり数円〜十数円かかる）
 *   AI を替えて比べるときは RECEIPT_MODEL を替える（例 claude-haiku-5-5 と claude-sonnet-5-5。mywork#1729 K2）。
 *   Anthropic に直接つなぐ経路は費用を返さないので、トークン数と公表の単価（lib/receipt/pricing.ts）から見込みを出す
 */

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { todayJst } from "@/lib/date/jst";
import { MAX_EDGE } from "@/lib/image/compress";
import { validateReceiptImage } from "@/lib/receipt/image";
import { readReceipt, ReceiptReadError } from "@/lib/receipt/parser";
import { getReceiptProvider } from "@/lib/receipt/providers";
import { draftOutcome } from "@/lib/receipt/outcome";
import { estimateReceiptCostUsd } from "@/lib/receipt/pricing";
import {
  CHECKS,
  evalRowsToCsv,
  scoreReceipt,
  summarizeEval,
  type ReceiptAnswer,
  type ReceiptEvalRow,
} from "@/lib/receipt/eval";

const PHOTO_EXT = new Set([".jpg", ".jpeg", ".png", ".webp", ".heic"]);
const JPEG_QUALITY = 80;
/** 円に直すときの為替（資料 2026-12-05 の 3章と同じ 1ドル=150円）。画面の目安だけに使う */
const YEN_PER_USD = 150;

interface Options {
  dir: string;
  limit: number;
  dryRun: boolean;
  yes: boolean;
}

function parseArgs(argv: string[]): Options {
  const options: Options = {
    dir: path.join(os.homedir(), ".local/share/kakebo-receipt-eval"),
    limit: Infinity,
    dryRun: false,
    yes: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--limit") options.limit = Math.max(1, Number(argv[++i]) || 1);
    else if (arg === "--dry-run") options.dryRun = true;
    else if (arg === "--yes") options.yes = true;
    else if (!arg.startsWith("--")) options.dir = path.resolve(arg);
    else throw new Error(`知らない引数です: ${arg}`);
  }
  return options;
}

/**
 * 評価フォルダがこのリポ（git の作業ツリー）の中なら止める。
 * 写真をうっかり commit して公開リポに上げる事故を、置き場所の段階で防ぐため。
 */
function refuseInsideRepo(dir: string) {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
  const relative = path.relative(repoRoot, dir);
  if (!relative.startsWith("..") && !path.isAbsolute(relative)) {
    throw new Error("評価フォルダがリポの中にあります。写真は公開リポに入れないので、リポの外（既定 ~/.local/share/kakebo-receipt-eval）に置いてください。");
  }
}

/** アプリのブラウザ側の縮小と同じ形にする（sips が無い環境では元のまま読む） */
function toAppImage(source: string, workDir: string): Uint8Array | null {
  const out = path.join(workDir, `${path.basename(source)}.jpg`);
  try {
    execFileSync("sips", ["-s", "format", "jpeg", "-s", "formatOptions", String(JPEG_QUALITY), "-Z", String(MAX_EDGE), source, "--out", out], {
      stdio: "ignore",
    });
  } catch {
    return null;
  }
  return existsSync(out) ? new Uint8Array(readFileSync(out)) : null;
}

async function readAnswers(dir: string): Promise<Record<string, ReceiptAnswer>> {
  const answersDir = path.join(dir, "answers");
  if (!existsSync(answersDir)) return {};
  const answers: Record<string, ReceiptAnswer> = {};
  for (const file of await readdir(answersDir)) {
    if (path.extname(file) !== ".json") continue;
    answers[path.basename(file, ".json")] = JSON.parse(await readFile(path.join(answersDir, file), "utf8"));
  }
  return answers;
}

const pct = (pass: number, scored: number) => (scored === 0 ? "—" : `${Math.round((pass / scored) * 100)}%（${pass}/${scored}）`);

async function main() {
  const options = parseArgs(process.argv.slice(2));
  refuseInsideRepo(options.dir);
  const photosDir = path.join(options.dir, "photos");
  if (!existsSync(photosDir)) throw new Error(`写真のフォルダがありません: ${photosDir}（手順は docs/procedures.md「レシートの評価」）`);

  const photos = (await readdir(photosDir))
    .filter((file) => PHOTO_EXT.has(path.extname(file).toLowerCase()))
    .sort()
    .slice(0, options.limit);
  const answers = await readAnswers(options.dir);
  const provider = getReceiptProvider();
  console.log(`写真 ${photos.length}枚・正解 ${photos.filter((p) => answers[path.parse(p).name]).length}枚・読み取り ${provider.name}（${provider.model}）`);
  if (options.dryRun) return;
  if (provider.name !== "mock" && !options.yes) {
    throw new Error("本物の AI で読むとお金がかかります。よければ --yes を付けてください。");
  }

  // 1枚ずつ: そろえる → 検査 → 読む → 採点。失敗しても次の枚へ進む
  const workDir = await mkdtemp(path.join(os.tmpdir(), "kakebo-receipt-eval-"));
  const rows: ReceiptEvalRow[] = [];
  try {
    for (const photo of photos) {
      const name = path.parse(photo).name;
      const source = path.join(photosDir, photo);
      const bytes = toAppImage(source, workDir) ?? new Uint8Array(await readFile(source));
      const check = validateReceiptImage(bytes);
      if (!check.ok) {
        rows.push({ name, ok: false, failure: check.code, seconds: 0, warningCodes: [], checks: {} });
        continue;
      }
      const started = performance.now();
      try {
        const result = await readReceipt(provider, bytes, check.mediaType, { today: todayJst() });
        const outcome = draftOutcome(result.draft);
        rows.push({
          name,
          ok: true,
          seconds: (performance.now() - started) / 1000,
          draftStatus: outcome.draftStatus,
          warningCodes: outcome.warningCodes,
          checks: scoreReceipt(result.draft, answers[name] ?? {}),
          // OpenRouter は費用を返す。Anthropic 直接は返さないので、トークン数と単価から見込む
          costUsd: result.usage.costUsd ?? estimateReceiptCostUsd(result.model, result.usage.inputTokens, result.usage.outputTokens),
        });
      } catch (e) {
        const failure = e instanceof ReceiptReadError ? e.reason : "provider_error";
        rows.push({ name, ok: false, failure, seconds: (performance.now() - started) / 1000, warningCodes: [], checks: {} });
      }
      process.stdout.write(".");
    }
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
  process.stdout.write("\n");

  // 結果を手元のフォルダに書き、件数と割合だけを画面に出す
  const summary = summarizeEval(rows, answers);
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const resultsDir = path.join(options.dir, "results");
  // 同じ提供元で AI だけ替えて比べるので、ファイル名にモデルも入れる（上書き・取り違えを防ぐ）
  const tag = `${provider.name}_${provider.model.replace(/[^a-zA-Z0-9.-]/g, "-")}`;
  await mkdir(resultsDir, { recursive: true });
  await writeFile(path.join(resultsDir, `${stamp}_${tag}.csv`), evalRowsToCsv(rows));
  await writeFile(
    path.join(resultsDir, `${stamp}_${tag}.json`),
    JSON.stringify({ provider: provider.name, model: provider.model, ...summary }, null, 2)
  );

  console.log(`読めた ${summary.succeeded}/${summary.photos}・失敗 ${summary.failed}`);
  const labels: Record<(typeof CHECKS)[number], string> = {
    total: "合計が正しい",
    date: "日付が正しい",
    merchant: "店名が正しい",
    itemCount: "明細の行数が正しい",
    itemsMatch: "明細の和が合計と合う",
    noWarning: "警告なしで読めた",
  };
  for (const name of CHECKS) console.log(`  ${labels[name]}: ${pct(summary.checks[name].pass, summary.checks[name].scored)}`);
  const codes = Object.entries(summary.warningCodes).sort((a, b) => b[1] - a[1]);
  if (codes.length > 0) console.log(`  警告の種類: ${codes.map(([code, n]) => `${code} ${n}`).join("・")}`);
  console.log(`  秒数: 中央値 ${summary.seconds.median?.toFixed(1) ?? "—"}・最大 ${summary.seconds.max?.toFixed(1) ?? "—"}`);
  if (summary.costUsd > 0) console.log(`  費用: $${summary.costUsd.toFixed(4)}`);
  if (summary.costUsdPerReceipt !== null) {
    console.log(`  1枚あたり: $${summary.costUsdPerReceipt.toFixed(5)}（約${(summary.costUsdPerReceipt * YEN_PER_USD).toFixed(2)}円、1ドル=${YEN_PER_USD}円）`);
  }
  console.log(`結果: ${resultsDir}/${stamp}_${tag}.csv`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
