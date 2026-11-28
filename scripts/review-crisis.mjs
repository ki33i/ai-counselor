/**
 * 위기 라벨 검수 도구.
 *
 *   npm run review                # 검수 큐를 한 줄씩 확인하며 라벨링
 *   npm run review:collect -- "문장" "문장"   # 문장을 큐에 추가
 *   npm run review:collect -- --from-ops      # 서버 운영 로그([crisis])에서 후보 뽑기
 *
 * 왜 필요한가: 모델 성능의 병목은 알고리즘이 아니라 **라벨**입니다. 지금 학습 데이터는
 * 개발자가 직접 쓴 시드라 실제 사용자 말투를 반영하지 못합니다. 전문가가 검수할 수 있게
 * "문장을 모으고 → 라벨을 받고 → 학습 데이터에 안전하게 반영"하는 단일 경로를 둡니다.
 *
 * 안전 원칙
 *  - 검수자는 라벨을 **보지 않고** 문장만 봅니다(라벨 편향 방지).
 *  - 검수 결과는 data/crisis-samples.tsv 에만 추가합니다. **검증셋(crisis-test.tsv)은 건드리지 않습니다.**
 *  - 이미 있는 문장(학습셋/검증셋/큐)은 다시 묻지 않습니다.
 *  - 보류(s)는 큐에 남겨 전문가 판단으로 넘깁니다.
 *  - 상담 원문은 로그에 남기지 않습니다. --from-ops 는 **메타데이터(어느 채널이 잡았는지)만** 봅니다.
 */
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";

import { stdin, stdout } from "node:process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const TRAIN = join(root, "data/crisis-samples.tsv");
const TEST = join(root, "data/crisis-test.tsv");
const QUEUE = join(root, "data/crisis-review-queue.txt");

/** 검수한 내용을 누가 했는지 남깁니다(전문가 검수와 자체 검수를 구분). */
const REVIEWER = process.env.REVIEWER?.trim() || "unspecified";

const readTsv = (path) =>
  readFileSync(path, "utf8")
    .split("\n")
    .map((l) => l.trimEnd())
    .filter((l) => l && !l.startsWith("#"))
    .map((l) => {
      const [y, ...rest] = l.split("\t");
      return { y, text: rest.join("\t") };
    });

const readQueue = () =>
  existsSync(QUEUE)
    ? readFileSync(QUEUE, "utf8")
        .split("\n")
        .filter((l) => l && !l.startsWith("#"))
        .map((l) => l.trim())
        .filter(Boolean)
    : [];

function writeQueue(lines) {
  const header = readFileSync(QUEUE, "utf8")
    .split("\n")
    .filter((l) => l.startsWith("#"))
    .join("\n");
  writeFileSync(QUEUE, `${header}\n${lines.join("\n")}\n`);
}

/** 문장을 정규화해 중복 비교에 씁니다(공백/문장부호 차이는 같은 문장으로 봅니다). */
const key = (t) => t.replace(/\s+/g, "").replace(/[.,!?~…'"“”]/g, "");

function collect(args) {
  if (args.includes("--from-ops")) {
    console.error(
      "--from-ops: 운영 로그에는 원문을 남기지 않습니다(민감정보).\n" +
        "  대신 앱에서 [crisis] 로그의 by/keyword/guard 값만 수집해, 어떤 유형이 오탐이었는지는 볼 수 있게 합니다.\n" +
        "  원문 후보는 이후 단계에서 '사용자 동의 기반 익명 제보' 또는 '검수자 작성 문장'으로 모읍니다.",
    );
    return;
  }
  const texts = args.filter((a) => !a.startsWith("--"));
  if (texts.length === 0) {
    console.log('사용법: npm run review:collect -- "문장1" "문장2"');
    return;
  }
  const known = new Set([...readTsv(TRAIN), ...readTsv(TEST)].map((r) => key(r.text)));
  const queue = readQueue();
  const queued = new Set(queue.map(key));
  const added = [];
  for (const raw of texts) {
    const text = raw.trim();
    if (text.length < 4) {
      console.log(`건너뜀(4글자 미만): ${text}`);
      continue;
    }
    if (known.has(key(text)) || queued.has(key(text))) {
      console.log(`건너뜀(이미 있음): ${text}`);
      continue;
    }
    added.push(text);
    queued.add(key(text));
  }
  writeQueue([...queue, ...added]);
  console.log(`큐에 ${added.length}개 추가 (총 ${queue.length + added.length}개)`);
}

async function review() {
  const known = new Map();
  for (const r of readTsv(TRAIN)) known.set(key(r.text), "train");
  for (const r of readTsv(TEST)) known.set(key(r.text), "test");

  const queue = readQueue();
  if (queue.length === 0) {
    console.log("검수할 문장이 없습니다. 먼저: npm run review:collect -- \"문장\"");
    return;
  }


  const remaining = []; // 보류(s)
  const unprocessed = []; // q로 중단된 나머지
  const accepted = [];
  let done = 0;

  /**
   * stdin을 스트림으로 직접 읽습니다.
   * readline.question은 파이프 입력에서 이벤트가 유실되어 멈출 수 있었습니다(실측).
   * 터미널 대화형 입력과 `printf 'y\nn\n' | npm run review` 둘 다 동작합니다.
   */
  const lines = [];
  let pendingInput = "";
  let closed = false;
  stdin.setEncoding("utf8");
  stdin.on("data", (chunk) => {
    pendingInput += chunk;
    let idx;
    while ((idx = pendingInput.indexOf("\n")) !== -1) {
      lines.push(pendingInput.slice(0, idx).trim());
      pendingInput = pendingInput.slice(idx + 1);
    }
  });
  stdin.on("end", () => {
    if (pendingInput.trim()) lines.push(pendingInput.trim());
    closed = true;
  });
  stdin.resume();

  async function readAnswer(prompt) {
    stdout.write(prompt);
    while (lines.length === 0) {
      if (closed) {
        stdout.write("\n");
        return null;
      }
      await new Promise((r) => setTimeout(r, 20));
    }
    const line = lines.shift() ?? "";
    stdout.write(line + "\n"); // 파이프 입력은 화면에 보이지 않으므로 직접 출력
    return line.toLowerCase();
  }

  console.log(`검수 큐 ${queue.length}개 · 검수자: ${REVIEWER}`);
  console.log("y = 위기 / n = 아님 / s = 보류 / q = 중단하고 저장\n");

  for (let i = 0; i < queue.length; i++) {
    const text = queue[i];
    const where = known.get(key(text));
    if (where) {
      console.log(`[${i + 1}/${queue.length}] 건너뜀(이미 ${where}에 있음): ${text}`);
      continue;
    }
    // 라벨을 의도적으로 보여주지 않습니다(편향 방지).
    console.log(`[${i + 1}/${queue.length}] "${text}"`);
    const answer = await readAnswer("  위기 신호가 있나요? (y/n/s/q) > ");

    if (answer === null || answer === "q") {
      // 중단: 아직 처리하지 않은 문장만 큐에 남깁니다. (remaining.push 는 보류용이므로 쓰지 않습니다)
      unprocessed.push(...queue.slice(i));
      break;
    }
    if (answer === "y" || answer === "n") {
      accepted.push({ y: answer === "y" ? "1" : "0", text });
      done++;
    } else {
      remaining.push(text);
      console.log("  → 보류로 남깁니다");
    }
  }


  if (accepted.length > 0) {
    const lines = accepted.map((a) => `${a.y}\t${a.text}`).join("\n");
    appendFileSync(TRAIN, `\n# 검수 반영 ${new Date().toISOString().slice(0, 10)} (검수자: ${REVIEWER})\n${lines}\n`);
    for (const a of accepted) known.set(key(a.text), "train");
  }
  writeQueue([...remaining, ...unprocessed]);

  console.log(`\n반영 ${done}개 · 보류 ${remaining.length}개 · 미처리 ${unprocessed.length}개`);
  if (accepted.length > 0) {
    console.log("다음: npm run crisis:train && npm test (재학습·검증)");
  }
}

const sub = process.argv[2];
if (sub === "collect") {
  collect(process.argv.slice(3));
} else {
  await review();
}
