import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  buildTaskboardWorkerCreateOptions,
  buildTaskboardAutomationName,
  buildTaskboardAutomationPrompt,
  buildTaskboardAutomationSpec,
  parseTaskboardAutomationHostRequest,
  reconcileTaskboardAutomation,
  resolveTaskboardWorkerProfile,
  taskboardAutomationPolicyOperation,
} from "../shared/taskboard-automation.mjs";

const baseRequest = {
  id: "host-request-1",
  action: "automation",
  requestId: "iframe-request-1",
  operation: "ensure-active",
  taskboardProjectId: "ppt-skill",
  codexProjectId: "codex-project-123",
  codexProjectKind: "local",
  codexHostId: "local",
  projectName: "PPT Skill",
  workspacePath: "/Users/example/Documents/ppt-skill",
  skillPath: "/Users/example/taskboard/skills/manage-taskboard/SKILL.md",
  enabledByUser: true,
  quotaAware: false,
  intervalMinutes: 5,
  model: "gpt-5.5",
  reasoningEffort: "high",
};

const remoteRequest = {
  ...baseRequest,
  codexProjectId: "remote-project-123",
  codexProjectKind: "remote",
  codexHostId: "remote-ssh-discovered:merlin-agent",
  projectName: "Playground",
  workspacePath: "/mlx_devbox/users/example/playground",
  remoteProjects: [
    {
      codexProjectId: "remote-project-123",
      codexProjectKind: "remote",
      codexHostId: "remote-ssh-discovered:merlin-agent",
      workspacePath: "/mlx_devbox/users/example/playground",
    },
    {
      codexProjectId: "remote-worktree-456",
      codexProjectKind: "remote",
      codexHostId: "remote-ssh-discovered:merlin-agent",
      workspacePath: "/mlx_devbox/users/example/playground-worktree",
    },
  ],
};

test("the automation host request accepts catalog-provided project automation options", () => {
  assert.deepEqual(parseTaskboardAutomationHostRequest(baseRequest), baseRequest);
  assert.equal(
    parseTaskboardAutomationHostRequest({ ...baseRequest, operation: "delete" }),
    null,
  );
  assert.equal(
    parseTaskboardAutomationHostRequest({ ...baseRequest, method: "automation-delete" }),
    null,
  );
  assert.equal(
    parseTaskboardAutomationHostRequest({ ...baseRequest, prompt: "arbitrary" }),
    null,
  );
  assert.deepEqual(
    parseTaskboardAutomationHostRequest({ ...baseRequest, intervalMinutes: 10 }),
    { ...baseRequest, intervalMinutes: 10 },
  );
  assert.equal(
    parseTaskboardAutomationHostRequest({ ...baseRequest, intervalMinutes: 7 }),
    null,
  );
  assert.equal(
    parseTaskboardAutomationHostRequest({
      ...baseRequest,
      model: "gpt-5.6-sol",
      reasoningEffort: "ultra",
    })?.reasoningEffort,
    "ultra",
  );
  assert.deepEqual(
    parseTaskboardAutomationHostRequest({
      ...baseRequest,
      model: "gemini-3.1-pro-preview",
      reasoningEffort: "xhigh",
    }),
    {
      ...baseRequest,
      model: "gemini-3.1-pro-preview",
      reasoningEffort: "xhigh",
    },
  );
  assert.deepEqual(
    parseTaskboardAutomationHostRequest({
      ...baseRequest,
      effectiveWorkerProfile: {
        model: "gpt-5.6-luna",
        reasoningEffort: "xhigh",
        source: "worker-reported",
      },
    })?.effectiveWorkerProfile,
    {
      model: "gpt-5.6-luna",
      reasoningEffort: "xhigh",
      source: "worker-reported",
    },
  );
  assert.equal(
    parseTaskboardAutomationHostRequest({
      ...baseRequest,
      effectiveWorkerProfile: {
        model: "gpt-5.6-luna",
        reasoningEffort: "xhigh",
        source: "project-preset",
      },
    }),
    null,
  );
  assert.equal(
    parseTaskboardAutomationHostRequest({ ...baseRequest, reasoningEffort: "xhigh" })?.reasoningEffort,
    "xhigh",
  );
  assert.equal(
    parseTaskboardAutomationHostRequest({ ...baseRequest, workspacePath: "relative/path" }),
    null,
  );
  assert.deepEqual(parseTaskboardAutomationHostRequest(remoteRequest), remoteRequest);
  const windowsRemoteRequest = {
    ...remoteRequest,
    workspacePath: String.raw`C:\Users\admin\Documents\dashi-taskboard`,
    remoteProjects: [{
      codexProjectId: "remote-project-123",
      codexProjectKind: "remote",
      codexHostId: "remote-ssh-discovered:merlin-agent",
      workspacePath: String.raw`C:\Users\admin\Documents\dashi-taskboard`,
    }],
  };
  assert.deepEqual(
    parseTaskboardAutomationHostRequest(windowsRemoteRequest),
    windowsRemoteRequest,
  );
  assert.equal(
    parseTaskboardAutomationHostRequest({ ...remoteRequest, codexHostId: "local" }),
    null,
  );
  assert.equal(
    parseTaskboardAutomationHostRequest({ ...baseRequest, codexHostId: "remote-host" }),
    null,
  );
});

test("the stable name and generated prompt are project-scoped and encode the claim protocol", () => {
  assert.equal(
    buildTaskboardAutomationName(baseRequest),
    "Taskboard 自動認領 · ppt-skill",
  );

  const prompt = buildTaskboardAutomationPrompt(baseRequest);
  assert.match(
    prompt,
    /\[\$manage-taskboard\]\(\/Users\/example\/taskboard\/skills\/manage-taskboard\/SKILL\.md\)/,
  );
  assert.match(prompt, /\[\$manage-taskboard\]\([^)]*\) e-taskboard /);
  assert.match(prompt, /PPT Skill/);
  assert.match(prompt, /every 5 minutes/);
  assert.match(prompt, /ppt-skill/);
  assert.match(prompt, /\/Users\/example\/Documents\/ppt-skill/);
  assert.match(prompt, /Process only one eligible todo per run/);
  assert.match(prompt, /issue get/);
  assert.match(prompt, /comment list/);
  assert.match(prompt, /just-read version/);
  assert.match(prompt, /in_progress/);
  assert.match(prompt, /stale version causes a conflict/);
  assert.match(prompt, /record changes, validation, execution result, and remaining risks/);
  assert.match(prompt, /in_review/);
  assert.match(prompt, /bound to a branch or worktree/);
  assert.match(prompt, /Codex list_threads/);
  assert.match(prompt, /list_threads with limit=50/);
  assert.match(prompt, /merge pinnedThreads and threads/);
  assert.match(prompt, /projectId="codex-project-123"/);
  assert.match(prompt, /hostId="local"/);
  assert.match(prompt, /cwd="\/Users\/example\/Documents\/ppt-skill"/);
  assert.match(prompt, /Upgrade it in place/);
  assert.match(prompt, /--binding-thread-id "\$CODEX_THREAD_ID"/);
  assert.match(prompt, /Every later issue move must explicitly pass ownedVersion and all five complete binding fields/);
  assert.match(prompt, /Never omit binding, downgrade a complete binding to legacy local/);
  assert.doesNotMatch(prompt, /automation_update/);
  assert.match(prompt, /Taskboard host will pause this automation/);
  assert.match(prompt, /PROJECT AUTOMATION PRESET/);
  assert.match(prompt, /Codex create_thread exactly once with model="gpt-5\.5" and thinking="high"/);
  assert.match(prompt, /existing complete binding or rework[\s\S]*omit model and thinking/);
  assert.match(prompt, /project preset change applies only to future unbound issues/);
  assert.match(prompt, /PROFILE_SOURCE=fallback/);
  assert.match(prompt, /EFFECTIVE_WORKER_PROFILE=UNVERIFIED/);
});

test("new unbound tasks inherit the project model and reasoning together", () => {
  const profile = resolveTaskboardWorkerProfile({
    projectPreset: { model: "Luna", reasoningEffort: "xhigh" },
    fallbackProfile: { model: "gpt-5.4", reasoningEffort: "medium" },
  });
  assert.deepEqual(profile, {
    model: "Luna",
    reasoningEffort: "xhigh",
    source: "project-preset",
    inherited: true,
    verified: false,
  });
  assert.deepEqual(buildTaskboardWorkerCreateOptions(profile), {
    model: "Luna",
    thinking: "xhigh",
  });
});

test("existing bound tasks preserve the effective worker profile after a preset change", () => {
  assert.deepEqual(resolveTaskboardWorkerProfile({
    projectPreset: { model: "New-model", reasoningEffort: "medium" },
    existingWorkerProfile: { model: "Luna", reasoningEffort: "xhigh" },
    hasExistingThreadBinding: true,
  }), {
    model: "Luna",
    reasoningEffort: "xhigh",
    source: "existing-worker",
    inherited: false,
    verified: true,
  });
});

test("new tasks after a project preset change use the new preset", () => {
  const profile = resolveTaskboardWorkerProfile({
    projectPreset: { model: "New-model", reasoningEffort: "low" },
    existingWorkerProfile: { model: "Old-model", reasoningEffort: "high" },
  });
  assert.equal(profile.model, "New-model");
  assert.equal(profile.reasoningEffort, "low");
  assert.equal(profile.source, "project-preset");
  assert.deepEqual(buildTaskboardWorkerCreateOptions(profile), {
    model: "New-model",
    thinking: "low",
  });
});

test("blocked-to-todo rework reuses the bound thread profile", () => {
  const profile = resolveTaskboardWorkerProfile({
    projectPreset: { model: "Changed-model", reasoningEffort: "medium" },
    existingWorkerProfile: { model: "Luna", reasoningEffort: "xhigh" },
    hasExistingThreadBinding: true,
  });
  assert.equal(profile.source, "existing-worker");
  assert.equal(profile.model, "Luna");
  assert.equal(profile.reasoningEffort, "xhigh");
  assert.equal(buildTaskboardWorkerCreateOptions(profile), null);
});

test("an explicit project reasoning preset never falls back to medium", () => {
  const profile = resolveTaskboardWorkerProfile({
    projectPreset: { model: "Luna", reasoningEffort: "xhigh" },
    fallbackProfile: { model: "Luna", reasoningEffort: "medium" },
  });
  assert.equal(profile.reasoningEffort, "xhigh");
  assert.notEqual(buildTaskboardWorkerCreateOptions(profile)?.thinking, "medium");
});

test("missing or invalid presets use an observable non-inherited fallback", () => {
  const profile = resolveTaskboardWorkerProfile({
    projectPreset: { model: "", reasoningEffort: "invalid" },
    fallbackProfile: { model: "Codex fallback", reasoningEffort: "medium" },
  });
  assert.deepEqual(profile, {
    model: "Codex fallback",
    reasoningEffort: "medium",
    source: "fallback",
    inherited: false,
    verified: false,
  });
  assert.deepEqual(buildTaskboardWorkerCreateOptions(profile), {
    model: "Codex fallback",
    thinking: "medium",
  });
  assert.deepEqual(resolveTaskboardWorkerProfile({
    projectPreset: null,
    fallbackProfile: null,
  }), {
    model: null,
    reasoningEffort: null,
    source: "unverified",
    inherited: false,
    verified: false,
  });
});

test("the remote automation prompt keeps taskctl local and delegates work to the SSH project", () => {
  const prompt = buildTaskboardAutomationPrompt(remoteRequest);
  assert.match(prompt, /runs only as a local Taskboard controller/);
  assert.match(prompt, /remote-ssh-discovered:merlin-agent/);
  assert.match(prompt, /\/mlx_devbox\/users\/example\/playground/);
  assert.match(prompt, /remote-worktree-456/);
  assert.match(prompt, /\/mlx_devbox\/users\/example\/playground-worktree/);
  assert.match(prompt, /Codex create_thread/);
  assert.match(prompt, /projectId:actualTarget\.codexProjectId/);
  assert.match(prompt, /Exact remote-project mappings currently available on the same saved host/);
  assert.match(prompt, /developmentContext\.type is worktree[\s\S]*workspacePath exactly equal to developmentContext\.path/);
  assert.match(prompt, /zero or multiple matches[\s\S]*target SSH worktree is not mapped[\s\S]*do not claim, create, or write the base project binding/);
  assert.match(prompt, /Never fall back to the base root, local, project name, another host/);
  assert.match(prompt, /Codex wait_threads/);
  assert.match(prompt, /remote session must not run taskctl/);
  assert.match(prompt, /complete threadBinding contains threadId, codexProjectId, codexProjectKind, codexHostId, and workspacePath/);
  assert.match(prompt, /current automation project and host are only initial targets for unbound issues/);
  assert.match(prompt, /threadId without a complete threadBinding[\s\S]*legacy local[\s\S]*--if-version[\s\S]*Do not send, create, or overwrite that binding/);
  assert.match(prompt, /local controller alone performs all claim, comment, and state writes/);
  assert.match(prompt, /use only its saved threadId and codexHostId with Codex send_message_to_thread/);
  assert.match(prompt, /After send succeeds, run issue get once[\s\S]*status is still todo[\s\S]*complete threadBinding exactly matches the saved binding[\s\S]*move it to in_progress[\s\S]*task\.version as ownedVersion/);
  assert.match(prompt, /Continue with the existing Codex wait_threads, result comment, and in_review path/);
  assert.doesNotMatch(prompt, /require the original remote session to judge and claim under this protocol/);
  assert.match(prompt, /For an unbound issue, pass --clear-binding-thread/);
  assert.match(prompt, /record task\.version as ownedVersion[\s\S]*Every later issue move in this run must explicitly pass --if-version ownedVersion/);
  assert.match(prompt, /If create_thread fails[\s\S]*ownedVersion[\s\S]*--if-version[\s\S]*--clear-binding-thread[\s\S]*back to todo/);
  assert.match(prompt, /On 409[\s\S]*stop and never reread a new version to overwrite it/);
  assert.match(prompt, /If the response is lost or uncertain[\s\S]*projectId equals ownedProjectId[\s\S]*status is this run's in_progress[\s\S]*threadBinding is empty or exactly matches the run's five-field binding/);
  assert.match(prompt, /An identical binding means the previous save succeeded[\s\S]*a different binding or any other changed check means exit/);
  assert.match(prompt, /If binding persistence is confirmed to have failed[\s\S]*remote threadId[\s\S]*move the issue to blocked/);
  assert.match(prompt, /If wait_threads fails[\s\S]*move the issue to blocked with ownedVersion/);
  assert.match(prompt, /Every issue move after worker confirmation must pass the complete remote binding/);
  assert.match(prompt, /do not scan or take over other in_progress/);
  assert.match(prompt, /move the issue to in_review/);
});

test("the generated automation command uses the packaged CLI and an argv runtime file", () => {
  const previous = process.env.CODEX_TASKBOARD_RUNTIME_FILE;
  process.env.CODEX_TASKBOARD_RUNTIME_FILE = "/Users/example/Library/Application Support/Codex Taskboard/launcher-runtime.json";
  try {
    const prompt = buildTaskboardAutomationPrompt(baseRequest);
    const cliPath = fileURLToPath(new URL("../cli/taskctl.mjs", import.meta.url));
    assert.ok(prompt.includes(
      `'${process.execPath}' '${cliPath}' --runtime-file '${process.env.CODEX_TASKBOARD_RUNTIME_FILE}'`,
    ));
    assert.ok(!prompt.includes(path.resolve(path.dirname(baseRequest.skillPath), "../..", "cli/taskctl.mjs")));
    assert.doesNotMatch(prompt, /CODEX_TASKBOARD_RUNTIME_FILE=/);
  } finally {
    if (previous === undefined) {
      delete process.env.CODEX_TASKBOARD_RUNTIME_FILE;
    } else {
      process.env.CODEX_TASKBOARD_RUNTIME_FILE = previous;
    }
  }
});

test("the generated cron spec uses the selected whitelisted local Codex options", () => {
  assert.deepEqual(buildTaskboardAutomationSpec(baseRequest), {
    kind: "cron",
    name: "Taskboard 自動認領 · ppt-skill",
    prompt: buildTaskboardAutomationPrompt(baseRequest),
    projectId: "codex-project-123",
    executionEnvironment: "local",
    localEnvironmentConfigPath: null,
    model: "gpt-5.5",
    reasoningEffort: "high",
    rrule: "RRULE:FREQ=MINUTELY;INTERVAL=5",
  });
  assert.deepEqual(buildTaskboardAutomationSpec({
    ...baseRequest,
    intervalMinutes: 30,
    model: "gpt-5.4",
    reasoningEffort: "medium",
  }), {
    ...buildTaskboardAutomationSpec(baseRequest),
    prompt: buildTaskboardAutomationPrompt({
      ...baseRequest,
      intervalMinutes: 30,
      model: "gpt-5.4",
      reasoningEffort: "medium",
    }),
    model: "gpt-5.4",
    reasoningEffort: "medium",
    rrule: "RRULE:FREQ=MINUTELY;INTERVAL=30",
  });
  assert.deepEqual(buildTaskboardAutomationSpec(remoteRequest), {
    kind: "cron",
    name: "Taskboard 自動認領 · ppt-skill",
    prompt: buildTaskboardAutomationPrompt(remoteRequest),
    projectId: null,
    executionEnvironment: "local",
    localEnvironmentConfigPath: null,
    model: "gpt-5.5",
    reasoningEffort: "high",
    rrule: "RRULE:FREQ=MINUTELY;INTERVAL=5",
  });
});

test("passive policy checks resume only after quota recovery", () => {
  const passiveAvailable = {
    explicit: false,
    previousQuotaState: "available",
    quotaState: "available",
    currentStatus: "PAUSED",
  };
  assert.equal(
    taskboardAutomationPolicyOperation(
      { ...baseRequest, quotaAware: true },
      passiveAvailable,
    ),
    "list",
  );
  assert.equal(
    taskboardAutomationPolicyOperation(
      { ...baseRequest, quotaAware: true },
      { ...passiveAvailable, quotaState: "unknown" },
    ),
    "list",
  );
  assert.equal(
    taskboardAutomationPolicyOperation(
      { ...baseRequest, quotaAware: true },
      { ...passiveAvailable, previousQuotaState: "blocked" },
    ),
    "ensure-active",
  );
  assert.equal(
    taskboardAutomationPolicyOperation(
      { ...baseRequest, quotaAware: true },
      { ...passiveAvailable, explicit: true },
    ),
    "ensure-active",
  );
  assert.equal(
    taskboardAutomationPolicyOperation(
      { ...baseRequest, quotaAware: false },
      { ...passiveAvailable, currentStatus: "ACTIVE" },
    ),
    "ensure-active",
  );
  assert.equal(
    taskboardAutomationPolicyOperation(
      { ...baseRequest, quotaAware: false },
      { ...passiveAvailable, currentStatus: "ACTIVE", hasTodo: false },
    ),
    "pause",
  );
});

test("ensure-active updates a matching automation by id with a complete active spec", async () => {
  const existing = {
    id: "automation-1",
    status: "ACTIVE",
    kind: "cron",
    name: "Taskboard 自動認領 · ppt-skill",
    prompt: "old prompt",
    projectId: "old-project",
    executionEnvironment: "local",
    localEnvironmentConfigPath: null,
    model: "gpt-5.5",
    reasoningEffort: "medium",
    rrule: "FREQ=HOURLY",
    createdAt: "2026-07-25T00:00:00.000Z",
    internalRevision: 4,
  };
  const calls = [];
  const response = await reconcileTaskboardAutomation(
    { ...baseRequest, automationId: "automation-1" },
    async (method, params) => {
      calls.push({ method, params });
      if (method === "list-automations") return { items: [existing] };
      return { item: params };
    },
  );

  const spec = buildTaskboardAutomationSpec(baseRequest);
  assert.deepEqual(calls, [
    { method: "list-automations", params: {} },
    {
      method: "automation-update",
      params: {
        ...spec,
        id: "automation-1",
        status: "ACTIVE",
      },
    },
  ]);
  assert.deepEqual(response, {
    item: { ...spec, id: "automation-1", status: "ACTIVE" },
  });
});

test("ensure-active is idempotent when the listed automation already matches", async () => {
  const existing = {
    id: "automation-1",
    status: "ACTIVE",
    ...buildTaskboardAutomationSpec(baseRequest),
    createdAt: "2026-07-25T00:00:00.000Z",
  };
  const calls = [];
  const response = await reconcileTaskboardAutomation(
    { ...baseRequest, automationId: "automation-1" },
    async (method, params) => {
      calls.push({ method, params });
      return { items: [existing] };
    },
  );

  assert.deepEqual(calls, [{ method: "list-automations", params: {} }]);
  assert.deepEqual(response, { item: existing });
});

test("a foreign automation id never grants control outside the project", async () => {
  const foreign = {
    id: "foreign-automation",
    status: "ACTIVE",
    ...buildTaskboardAutomationSpec({
      ...baseRequest,
      taskboardProjectId: "another-project",
    }),
  };
  const ensureCalls = [];
  await reconcileTaskboardAutomation(
    { ...baseRequest, automationId: foreign.id },
    async (method, params) => {
      ensureCalls.push({ method, params });
      if (method === "list-automations") return { items: [foreign] };
      return { item: params };
    },
  );
  assert.deepEqual(ensureCalls, [
    { method: "list-automations", params: {} },
    { method: "automation-create", params: buildTaskboardAutomationSpec(baseRequest) },
  ]);

  const pauseCalls = [];
  const paused = await reconcileTaskboardAutomation(
    { ...baseRequest, operation: "pause", automationId: foreign.id },
    async (method, params) => {
      pauseCalls.push({ method, params });
      return { items: [foreign] };
    },
  );
  assert.deepEqual(pauseCalls, [{ method: "list-automations", params: {} }]);
  assert.deepEqual(paused, { error: "not-found" });
});

test("ensure-active falls back to the stable name and otherwise creates", async () => {
  const matching = {
    id: "automation-by-name",
    status: "PAUSED",
    ...buildTaskboardAutomationSpec(baseRequest),
  };
  const updateCalls = [];
  await reconcileTaskboardAutomation(baseRequest, async (method, params) => {
    updateCalls.push({ method, params });
    if (method === "list-automations") return { items: [matching] };
    return { item: params };
  });
  assert.equal(updateCalls[1].method, "automation-update");
  assert.equal(updateCalls[1].params.id, "automation-by-name");

  const createCalls = [];
  const created = await reconcileTaskboardAutomation(baseRequest, async (method, params) => {
    createCalls.push({ method, params });
    if (method === "list-automations") return { items: [] };
    return { item: { id: "created-1", status: "ACTIVE", ...params } };
  });
  assert.deepEqual(createCalls, [
    { method: "list-automations", params: {} },
    { method: "automation-create", params: buildTaskboardAutomationSpec(baseRequest) },
  ]);
  assert.equal(created.item.id, "created-1");
});

test("pause never creates and list returns only sanitized matching project automations", async () => {
  const matching = {
    id: "matching",
    status: "ACTIVE",
    ...buildTaskboardAutomationSpec(baseRequest),
    untrustedListField: "must not be echoed into an update",
  };
  const unrelated = {
    id: "unrelated",
    status: "ACTIVE",
    ...buildTaskboardAutomationSpec({
      ...baseRequest,
      taskboardProjectId: "another-project",
    }),
  };

  const pauseCalls = [];
  const paused = await reconcileTaskboardAutomation(
    { ...baseRequest, operation: "pause" },
    async (method, params) => {
      pauseCalls.push({ method, params });
      if (method === "list-automations") return { items: [unrelated, matching] };
      return { item: params };
    },
  );
  assert.deepEqual(pauseCalls, [
    { method: "list-automations", params: {} },
    {
      method: "automation-update",
      params: {
        ...buildTaskboardAutomationSpec(baseRequest),
        id: "matching",
        status: "PAUSED",
      },
    },
  ]);
  assert.deepEqual(paused, {
    item: {
      ...buildTaskboardAutomationSpec(baseRequest),
      id: "matching",
      status: "PAUSED",
    },
  });

  const notFoundCalls = [];
  const notFound = await reconcileTaskboardAutomation(
    { ...baseRequest, operation: "pause", taskboardProjectId: "missing" },
    async (method, params) => {
      notFoundCalls.push({ method, params });
      return { items: [matching, unrelated] };
    },
  );
  assert.deepEqual(notFoundCalls, [{ method: "list-automations", params: {} }]);
  assert.deepEqual(notFound, { error: "not-found" });

  const listed = await reconcileTaskboardAutomation(
    { ...baseRequest, operation: "list" },
    async () => ({ items: [unrelated, matching] }),
  );
  assert.deepEqual(listed, {
    items: [{
      id: "matching",
      status: "ACTIVE",
      model: "gpt-5.5",
      reasoningEffort: "high",
      rrule: "RRULE:FREQ=MINUTELY;INTERVAL=5",
    }],
  });

  const catalogPair = {
    ...matching,
    id: "catalog-pair",
    model: "gemini-3.1-pro-preview",
    reasoningEffort: "xhigh",
  };
  const catalogListed = await reconcileTaskboardAutomation(
    { ...baseRequest, operation: "list" },
    async () => ({ items: [catalogPair] }),
  );
  assert.deepEqual(catalogListed, {
    items: [{
      id: "catalog-pair",
      status: "ACTIVE",
      model: "gemini-3.1-pro-preview",
      reasoningEffort: "xhigh",
      rrule: "RRULE:FREQ=MINUTELY;INTERVAL=5",
    }],
  });
});

test("pause is idempotent for an already paused matching automation", async () => {
  const matching = {
    id: "matching",
    status: "PAUSED",
    ...buildTaskboardAutomationSpec(baseRequest),
  };
  const calls = [];
  const response = await reconcileTaskboardAutomation(
    { ...baseRequest, operation: "pause" },
    async (method, params) => {
      calls.push({ method, params });
      return { items: [matching] };
    },
  );
  assert.deepEqual(calls, [{ method: "list-automations", params: {} }]);
  assert.deepEqual(response, { item: matching });
});
