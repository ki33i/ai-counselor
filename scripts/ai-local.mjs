/**
 * 로컬 AI 한 번에 띄우기.
 *
 *   npm run ai:local                  # 자동: Ollama가 있으면 Ollama, 없으면 llama.cpp (+모델 자동 다운로드)
 *   npm run ai:local -- qwen3-4b      # 가벼운 모델
 *   npm run ai:local -- qwen3-30b     # 24GB 램이면 품질 좋은 MoE 모델
 *
 * 띄운 뒤에는 앱 .env.local에 다음을 넣으면 됩니다 (스크립트가 실행 시 안내도 출력합니다).
 *   AI_PROVIDER=openai
 *   AI_BASE_URL=http://localhost:8080/v1   (llama.cpp) 또는 http://localhost:11434/v1 (Ollama)
 *   AI_MODEL=local                          (llama.cpp) 또는 qwen3:8b (Ollama)
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const MODELS = {
  "gemma-3-4b": { ollama: "gemma3:4b", gguf: "ggml-org/gemma-3-4b-it-GGUF/gemma-3-4b-it-Q4_K_M.gguf" },
  "qwen3-4b": { ollama: "qwen3:4b", gguf: "unsloth/Qwen3-4B-GGUF/Qwen3-4B-Q4_K_M.gguf" },
  "qwen3-8b": { ollama: "qwen3:8b", gguf: "unsloth/Qwen3-8B-GGUF/Qwen3-8B-Q4_K_M.gguf" },
  "qwen3-30b": { ollama: "qwen3:30b", gguf: "unsloth/Qwen3-30B-A3B-GGUF/Qwen3-30B-A3B-Q4_K_M.gguf" },
};
const DEFAULT_MODEL = "qwen3-8b";

const arg = process.argv[2] ?? DEFAULT_MODEL;
const model = MODELS[arg];
if (!model) {
  console.log(`알 수 없는 모델 "${arg}". 사용 가능: ${Object.keys(MODELS).join(", ")}`);
  process.exit(1);
}

const backend = (process.env.AI_LOCAL_BACKEND ?? "auto").toLowerCase();
const HF_BASE = process.env.HF_ENDPOINT ?? "https://huggingface.co";
const MODELS_DIR = join(homedir(), ".cache", "ai-counselor", "models");

const has = (cmd) => spawnSync("which", [cmd], { stdio: "ignore" }).status === 0;

function run(cmd, args, { allowFail = false, quiet = false } = {}) {
  const r = spawnSync(cmd, args, { stdio: quiet ? "ignore" : "inherit" });
  if (r.status !== 0 && !allowFail) process.exit(r.status ?? 1);
  return r.status === 0;
}

/** 서버 프로세스를 띄우고 이 스크립트는 그 프로세스와 함께 살다 죽습니다. */
function serve(name, args) {
  const child = spawn(name, args, { stdio: "inherit" });
  child.on("error", (e) => {
    console.error(`❌ ${name} 실행 실패:`, e.message);
    process.exit(1);
  });
  child.on("exit", (code) => process.exit(code ?? 0));
  process.on("SIGINT", () => child.kill("SIGINT"));
}

function startOllama() {
  console.log(`▶ Ollama로 ${model.ollama} 실행`);
  if (!run("ollama", ["pull", model.ollama])) {
    console.log("ollama pull 실패. `ollama serve`가 실행 중인지 확인해 주세요.");
    process.exit(1);
  }
  console.log(`\n.env.local:\nAI_PROVIDER=openai\nAI_BASE_URL=http://localhost:11434/v1\nAI_MODEL=${model.ollama}\n`);
  serve("ollama", ["run", model.ollama]);
}

function llamaServerPath() {
  for (const p of ["/opt/homebrew/bin/llama-server", "/usr/local/bin/llama-server"]) if (existsSync(p)) return p;
  return has("llama-server") ? "llama-server" : null;
}

function startLlamaCpp() {
  let server = llamaServerPath();
  if (!server) {
    console.log("llama.cpp가 없어 설치를 시도합니다: brew install llama.cpp (몇 분 걸릴 수 있어요)");
    if (!has("brew")) {
      console.log("brew가 없습니다. https://github.com/ggml-org/llama.cpp/releases 에서 설치해 주세요.");
      process.exit(1);
    }
    run("brew", ["install", "llama.cpp"]);
    server = llamaServerPath() ?? "llama-server";
  }

  mkdirSync(MODELS_DIR, { recursive: true });
  // "repo/폴더/파일" → https://huggingface.co/repo/폴더/resolve/main/파일
  // (HuggingFace는 파일 페이지가 아니라 /resolve/main/ 경로로 원본 파일을 제공하며,
  //  경로의 마지막 폴더 뒤에 resolve가 와야 합니다)
  const parts = model.gguf.split("/");
  const fileName = parts.pop();
  const url = `${HF_BASE}/${parts.join("/")}/resolve/main/${fileName}`;
  const file = join(MODELS_DIR, url.split("/").pop());
  if (!existsSync(file)) {
    console.log(`▶ 모델 다운로드 (수 GB, ${MODELS_DIR}):\n  ${url}`);
    run("curl", ["-L", "--fail", "--progress-bar", "-o", file, url]);
  }

  console.log(`\n.env.local:\nAI_PROVIDER=openai\nAI_BASE_URL=http://localhost:8080/v1\nAI_MODEL=local\n`);
  console.log("▶ llama-server 시작 (포트 8080, Ctrl+C로 종료)\n");
  serve(server, ["-m", file, "--port", "8080", "-c", "8192", "--n-gpu-layers", "999", "--alias", "local"]);
}

if (backend === "ollama") {
  if (!has("ollama")) {
    console.log("Ollama가 없습니다. https://ollama.com/download 또는 `brew install ollama`");
    process.exit(1);
  }
  startOllama();
} else if (backend === "llamacpp") {
  startLlamaCpp();
} else if (has("ollama")) {
  startOllama();
} else {
  startLlamaCpp();
}
