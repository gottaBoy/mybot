import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CodingReportPicker } from "../src/workbench/CodingReportPicker";
import { codingReportPage, codingReportRef } from "./coding-report-fixture";

const m = vi.hoisted(() => ({
  states: [] as any[],
  refs: [] as any[],
  effects: [] as any[],
  pending: [] as any[],
  state: 0,
  ref: 0,
  effect: 0,
  buttons: [] as any[],
  checks: [] as any[],
  fetch: vi.fn(),
}));
vi.mock("react", async () => ({
  ...(await vi.importActual<typeof import("react")>("react")),
  useState: (initial: any) => {
    const index = m.state++;
    if (!(index in m.states))
      m.states[index] = typeof initial === "function" ? initial() : initial;
    return [
      m.states[index],
      (next: any) => {
        m.states[index] =
          typeof next === "function" ? next(m.states[index]) : next;
      },
    ];
  },
  useRef: (initial: any) => (m.refs[m.ref++] ??= { current: initial }),
  useEffect: (callback: any, deps: any[]) => {
    const index = m.effect++,
      before = m.effects[index];
    if (
      before &&
      deps.every((value, key) => Object.is(value, before.deps[key]))
    )
      return;
    m.pending.push(() => {
      before?.cleanup?.();
      m.effects[index] = { deps, cleanup: callback() };
    });
  },
}));
vi.mock("../src/components/ui", () => ({
  AppButton: (props: any) => {
    m.buttons.push(props);
    return createElement("button", null, props.label);
  },
  AppCheckbox: (props: any) => {
    m.checks.push(props);
    return createElement("label", null, props.label);
  },
  AppLoading: (props: any) => createElement("span", null, props.label),
}));
vi.mock("../src/workbench/coding-reports", async () => ({
  ...(await vi.importActual<typeof import("../src/workbench/coding-reports")>(
    "../src/workbench/coding-reports",
  )),
  fetchCodingReports: (...args: any[]) => m.fetch(...args),
}));
let props: any,
  html = "";
function render() {
  m.state = m.ref = m.effect = 0;
  m.buttons = [];
  m.checks = [];
  html = renderToStaticMarkup(createElement(CodingReportPicker, props));
  for (const callback of m.pending.splice(0)) callback();
}
async function settle() {
  for (let index = 0; index < 8; index++) {
    await Promise.resolve();
    render();
  }
}
const button = (label: string) =>
  m.buttons.find((value) => value.label === label);
beforeEach(() => {
  for (const effect of m.effects) effect?.cleanup?.();
  m.states = [];
  m.refs = [];
  m.effects = [];
  m.pending = [];
  m.fetch.mockReset().mockResolvedValue(codingReportPage);
  props = {
    taskId: "task-a",
    disabled: false,
    t: (_zh: string, en: string) => en,
    onChange: vi.fn(),
  };
});
describe("coding report picker", () => {
  it("reads metadata and never selects or previews automatically", async () => {
    render();
    await settle();
    expect(html).toContain("Accepted research");
    expect(m.checks[0].value).toBe(false);
    expect(props.onChange).not.toHaveBeenCalled();
    m.checks[0].onChange(true);
    expect(props.onChange).toHaveBeenCalledWith([codingReportRef]);
  });
  it("blocks a stale callback immediately when refresh starts and after a changed source arrives", async () => {
    render();
    await settle();
    const stale = m.checks[0];
    let finish: any;
    m.fetch.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    button("Refresh findings").onClick();
    render();
    stale.onChange(true);
    expect(props.onChange).not.toHaveBeenCalled();
    finish({
      ...codingReportPage,
      items: [
        {
          ...codingReportPage.items[0],
          reference: { ...codingReportRef, review_id: "new-review" },
        },
      ],
    });
    await settle();
    stale.onChange(true);
    expect(props.onChange).not.toHaveBeenCalled();
    m.checks[0].onChange(true);
    expect(props.onChange.mock.calls[0][0][0].review_id).toBe("new-review");
  });
  it("retains a chosen source across pages without permitting a third selection", async () => {
    props.selected = [codingReportRef, { ...codingReportRef, id: "report-b" }];
    m.fetch.mockResolvedValue({
      ...codingReportPage,
      items: [
        {
          ...codingReportPage.items[0],
          id: "report-c",
          reference: { ...codingReportRef, id: "report-c" },
        },
      ],
    });
    render();
    await settle();
    expect(m.checks[0].isDisabled).toBe(true);
    m.checks[0].onChange(true);
    expect(props.onChange).not.toHaveBeenCalled();
    button("Remove selected finding").onClick();
    expect(props.onChange).toHaveBeenCalledWith([
      { ...codingReportRef, id: "report-b" },
    ]);
  });
  it("keeps read errors distinct from an empty result and blocks old callbacks", async () => {
    render();
    await settle();
    const stale = m.checks[0];
    m.fetch.mockRejectedValueOnce(new Error("forbidden"));
    button("Refresh findings").onClick();
    render();
    await settle();
    expect(html).toContain("Findings could not be read");
    expect(html).not.toContain("No reports from completed research");
    stale.onChange(true);
    expect(props.onChange).not.toHaveBeenCalled();
  });
  it("discards late data after a Task switch and blocks previous handlers", async () => {
    render();
    await settle();
    const stale = m.checks[0];
    m.fetch.mockResolvedValue({
      ...codingReportPage,
      task_id: "task-b",
      items: [],
      total: 0,
    });
    props.taskId = "task-b";
    render();
    stale.onChange(true);
    expect(props.onChange).not.toHaveBeenCalled();
    await settle();
    expect(html).not.toContain("Accepted research");
  });
  it("blocks stale selection and removal handlers after capability/busy disable", async () => {
    props.selected = [codingReportRef];
    render();
    await settle();
    const stale = m.checks[0],
      remove = button("Remove selected finding");
    props.disabled = true;
    render();
    stale.onChange(false);
    remove.onClick();
    expect(props.onChange).not.toHaveBeenCalled();
  });
});
