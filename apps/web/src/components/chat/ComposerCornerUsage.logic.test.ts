import type { ServerProviderUsageWindow } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { windowsForModel } from "./ComposerCornerUsage.logic";

const window = (
  id: string,
  extra: Partial<ServerProviderUsageWindow> = {},
): ServerProviderUsageWindow => ({
  id,
  kind: "weekly",
  label: id,
  usedPercent: 10,
  ...extra,
});

describe("windowsForModel", () => {
  const windows = [
    window("five_hour", { kind: "session" }),
    window("seven_day"),
    window("seven_day_opus"),
    window("seven_day_sonnet"),
    window("gpt_only", { modelIds: ["gpt-5"] }),
    window("openai_pool", { providerIds: ["openai"] }),
  ];
  const ids = (model: string | null) => windowsForModel(windows, model).map((w) => w.id);

  it("keeps shared windows and the model's own scoped allowance", () => {
    expect(ids("claude-opus-5-5")).toEqual(["five_hour", "seven_day", "seven_day_opus"]);
  });

  it("matches explicit model and provider scopes", () => {
    expect(ids("gpt-5")).toEqual(["five_hour", "seven_day", "gpt_only"]);
    expect(ids("openai/gpt-4o")).toEqual(["five_hour", "seven_day", "openai_pool"]);
  });

  it("drops scoped windows when the model is unknown", () => {
    expect(ids(null)).toEqual(["five_hour", "seven_day"]);
  });
});
