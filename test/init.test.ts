import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from "vitest";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "auto-seed-init-test-"));
const configDir = path.join(tmpHome, ".auto-seed");
const configFile = path.join(configDir, "config.json");

const mocks = vi.hoisted(() => {
  const cancelSymbol = Symbol("clack:cancel");
  return {
    cancelSymbol,
    intro: vi.fn(),
    outro: vi.fn(),
    select: vi.fn(),
    confirm: vi.fn(),
    password: vi.fn(),
    text: vi.fn(),
    spinnerStart: vi.fn(),
    spinnerStop: vi.fn(),
    listModels: vi.fn(),
  };
});

vi.mock("@clack/prompts", () => ({
  CANCEL_SYMBOL: mocks.cancelSymbol,
  isCancel: (value: unknown) => value === mocks.cancelSymbol,
  intro: mocks.intro,
  outro: mocks.outro,
  select: mocks.select,
  confirm: mocks.confirm,
  password: mocks.password,
  text: mocks.text,
  spinner: () => ({
    start: mocks.spinnerStart,
    stop: mocks.spinnerStop,
  }),
}));

vi.mock("../src/llm/list-models.js", () => ({
  listModels: mocks.listModels,
}));

vi.mock("../src/util/paths.js", () => ({
  CONFIG_DIR: configDir,
  CONFIG_FILE: configFile,
}));

const { buildInitCommand } = await import("../src/commands/init.js");
const { loadConfig } = await import("../src/config/config.js");
const { CLIError } = await import("../src/util/errors.js");

const ENV_KEYS = ["ANTHROPIC_API_KEY", "OPENAI_API_KEY", "GEMINI_API_KEY"] as const;
const savedEnv: Partial<Record<(typeof ENV_KEYS)[number], string | undefined>> = {};

async function runInit(): Promise<void> {
  const cmd = buildInitCommand();
  await cmd.parseAsync([], { from: "user" });
}

describe("init command", () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    for (const key of ENV_KEYS) {
      savedEnv[key] = process.env[key];
      delete process.env[key];
    }
    await fsp.rm(configDir, { recursive: true, force: true });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    for (const key of ENV_KEYS) {
      if (savedEnv[key] === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = savedEnv[key];
      }
    }
  });

  afterAll(async () => {
    await fsp.rm(tmpHome, { recursive: true, force: true });
  });

  it("saves provider, API key, fetched model, and format", async () => {
    mocks.select
      .mockResolvedValueOnce("openai")
      .mockResolvedValueOnce("gpt-4o")
      .mockResolvedValueOnce("ts");
    mocks.password.mockResolvedValueOnce("  sk-openai-test-1234  ");
    mocks.listModels.mockResolvedValueOnce(["gpt-4o-mini", "gpt-4o"]);

    await runInit();

    expect(mocks.listModels).toHaveBeenCalledWith("openai", "sk-openai-test-1234");
    const modelSelectCall = mocks.select.mock.calls[1]?.[0] as
      | { options: Array<{ value: string; hint?: string }>; initialValue?: string }
      | undefined;
    expect(modelSelectCall?.initialValue).toBe("gpt-4o-mini");
    expect(modelSelectCall?.options[0]?.hint).toContain("★ recommended");

    const cfg = await loadConfig();
    expect(cfg).toEqual({
      provider: "openai",
      models: { openai: "gpt-4o" },
      apiKeys: { openai: "sk-openai-test-1234" },
      defaults: { format: "ts" },
    });
  });

  it("falls back to manual model text input when listModels fails", async () => {
    mocks.select.mockResolvedValueOnce("gemini").mockResolvedValueOnce("sql");
    mocks.password.mockResolvedValueOnce("AIza-test-key-12345");
    mocks.listModels.mockRejectedValueOnce(new Error("network error"));
    mocks.text.mockResolvedValueOnce("gemini-2.5-flash");

    await runInit();

    expect(mocks.text).toHaveBeenCalledTimes(1);
    expect(mocks.spinnerStop).toHaveBeenCalledWith(
      "Could not fetch models — you can type the model name manually.",
    );

    const cfg = await loadConfig();
    expect(cfg).toEqual({
      provider: "gemini",
      models: { gemini: "gemini-2.5-flash" },
      apiKeys: { gemini: "AIza-test-key-12345" },
      defaults: { format: "sql" },
    });
  });

  it("reuses environment API key without persisting it when confirmed", async () => {
    process.env.ANTHROPIC_API_KEY = "sk-ant-env-key-9999";
    mocks.select
      .mockResolvedValueOnce("anthropic")
      .mockResolvedValueOnce("claude-sonnet-4-6")
      .mockResolvedValueOnce("sql");
    mocks.confirm.mockResolvedValueOnce(true);
    mocks.listModels.mockResolvedValueOnce(["claude-haiku-4-5-20251001", "claude-sonnet-4-6"]);

    await runInit();

    expect(mocks.password).not.toHaveBeenCalled();
    expect(mocks.listModels).toHaveBeenCalledWith("anthropic", "sk-ant-env-key-9999");

    const cfg = await loadConfig();
    expect(cfg).toEqual({
      provider: "anthropic",
      models: { anthropic: "claude-sonnet-4-6" },
      apiKeys: {},
      defaults: { format: "sql" },
    });
  });

  it.each([
    [
      "provider",
      () => {
        mocks.select.mockResolvedValueOnce(mocks.cancelSymbol);
      },
    ],
    [
      "model",
      () => {
        mocks.select
          .mockResolvedValueOnce("openai")
          .mockResolvedValueOnce(mocks.cancelSymbol);
        mocks.password.mockResolvedValueOnce("sk-openai-test-1234");
        mocks.listModels.mockResolvedValueOnce(["gpt-4o-mini"]);
      },
    ],
    [
      "format",
      () => {
        mocks.select
          .mockResolvedValueOnce("openai")
          .mockResolvedValueOnce("gpt-4o-mini")
          .mockResolvedValueOnce(mocks.cancelSymbol);
        mocks.password.mockResolvedValueOnce("sk-openai-test-1234");
        mocks.listModels.mockResolvedValueOnce(["gpt-4o-mini"]);
      },
    ],
  ])("throws CLIError without saving when %s selection is cancelled", async (_step, setup) => {
    setup();

    await expect(runInit()).rejects.toMatchObject({
      name: CLIError.name,
      message: "Cancelled.",
      exitCode: 1,
    });
    expect(fs.existsSync(configFile)).toBe(false);
  });
});
