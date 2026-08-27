import { describe, expect, it } from "vitest";

import {
  getTaskboardI18n,
  resolveTaskboardLanguage,
  taskPriorityLabel,
  taskStatusLabel,
} from "./i18n";

describe("Taskboard localization", () => {
  it("resolves Chinese locales to the Taiwan locale", () => {
    expect(resolveTaskboardLanguage("zh-CN")).toBe("zh");
    expect(resolveTaskboardLanguage("zh_TW")).toBe("zh");
    expect(getTaskboardI18n("zh").locale).toBe("zh-TW");
    expect(getTaskboardI18n("en").locale).toBe("en");
  });

  it("uses Taiwan Traditional Chinese for UI labels", () => {
    const zh = getTaskboardI18n("zh");
    expect(zh.text("任務面板", "Taskboard")).toBe("任務面板");
    expect(zh.text("在新對話開啟", "Open in new conversation")).toBe("在新對話開啟");
    expect(taskStatusLabel("zh", "todo")).toBe("等待認領");
    expect(taskStatusLabel("zh", "in_progress")).toBe("處理中");
    expect(taskStatusLabel("zh", "in_review")).toBe("等待確認");
    expect(taskStatusLabel("zh", "blocked")).toBe("遇到阻礙");
    expect(taskPriorityLabel("zh", "none")).toBe("無優先順序");
    expect(taskPriorityLabel("en", "high")).toBe("High");
  });
});
