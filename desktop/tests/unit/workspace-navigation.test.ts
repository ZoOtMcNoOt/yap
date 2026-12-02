import { describe, expect, it } from "vitest";

import {
  initialWorkspaceNavigationState,
  workspaceNavigationEffectForIntent,
  workspaceNavigationStateForAction,
  type WorkspaceNavigationState,
} from "@/hooks/use-workspace-navigation";

function state(overrides: Partial<WorkspaceNavigationState> = {}): WorkspaceNavigationState {
  return { ...initialWorkspaceNavigationState, ...overrides };
}

describe("workspace navigation", () => {
  it("refreshes setup only for rail-driven details", () => {
    expect(workspaceNavigationEffectForIntent({ type: "openWorkspace", action: "details" }))
      .toBe("refreshDetails");
    expect(workspaceNavigationEffectForIntent({ type: "openWorkspace", action: "correct" }))
      .toBeUndefined();
    expect(workspaceNavigationEffectForIntent({ type: "openWorkspace", action: "home" }))
      .toBeUndefined();
    expect(workspaceNavigationEffectForIntent({ type: "openWorkspace", action: "knowledge" }))
      .toBeUndefined();
    expect(workspaceNavigationEffectForIntent({ type: "showDetails" })).toBeUndefined();
  });

  it("opens details without changing the workspace view", () => {
    expect(
      workspaceNavigationStateForAction(
        state({ activeRail: "home", workspaceView: "home" }),
        { type: "openWorkspace", action: "details" },
      ),
    ).toMatchObject({
      activeRail: "details",
      detailsOpen: true,
      workspaceView: "home",
    });
  });

  it("restores the active rail to the current workspace when details closes", () => {
    expect(
      workspaceNavigationStateForAction(
        state({ activeRail: "details", detailsOpen: true, workspaceView: "correct" }),
        { type: "closeDetails" },
      ),
    ).toMatchObject({
      activeRail: "correct",
      detailsOpen: false,
      workspaceView: "correct",
    });
  });

  it("opens help without changing the workspace view", () => {
    expect(
      workspaceNavigationStateForAction(
        state({ activeRail: "transcribe", workspaceView: "transcribe" }),
        { type: "openWorkspace", action: "help" },
      ),
    ).toMatchObject({
      activeRail: "help",
      helpOpen: true,
      workspaceView: "transcribe",
    });
  });

  it("dismisses setup and clears its target when navigating to a workspace", () => {
    const setup = workspaceNavigationStateForAction(state(), {
      type: "openWorkspace", action: "details", settingsTarget: "server",
    });
    expect(workspaceNavigationStateForAction(setup, {
      type: "openWorkspace", action: "transcribe",
    })).toMatchObject({
      workspaceView: "transcribe", activeRail: "transcribe", detailsOpen: false,
      helpOpen: false, settingsTarget: undefined,
    });
  });

  it("opens correction as a workspace", () => {
    expect(
      workspaceNavigationStateForAction(
        state({ activeRail: "home", workspaceView: "home" }),
        { type: "openWorkspace", action: "correct" },
      ),
    ).toMatchObject({
      activeRail: "correct",
      workspaceView: "correct",
    });
  });

  it("opens knowledge as a dedicated workspace", () => {
    expect(
      workspaceNavigationStateForAction(
        state({ activeRail: "home", workspaceView: "home" }),
        { type: "openWorkspace", action: "knowledge" },
      ),
    ).toMatchObject({
      activeRail: "knowledge",
      workspaceView: "knowledge",
    });
  });

  it("show details opens setup without changing the workspace view", () => {
    expect(
      workspaceNavigationStateForAction(
        state({ activeRail: "home", workspaceView: "home" }),
        { type: "showDetails" },
      ),
    ).toMatchObject({
      activeRail: "details",
      detailsOpen: true,
      workspaceView: "home",
    });
  });

  it("keeps Settings and Help under one mutually exclusive modal owner", () => {
    expect(workspaceNavigationStateForAction(
      state({ activeRail: "help", helpOpen: true }),
      { type: "openWorkspace", action: "details" },
    )).toMatchObject({ detailsOpen: true, helpOpen: false });
    expect(workspaceNavigationStateForAction(
      state({ activeRail: "details", detailsOpen: true }),
      { type: "openWorkspace", action: "help" },
    )).toMatchObject({ detailsOpen: false, helpOpen: true });
    expect(workspaceNavigationStateForAction(
      state({ activeRail: "help", helpOpen: true }),
      { type: "showDetails" },
    )).toMatchObject({ detailsOpen: true, helpOpen: false });
  });
});
