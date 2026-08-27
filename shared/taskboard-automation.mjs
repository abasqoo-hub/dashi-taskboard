import path from "node:path";
import { fileURLToPath } from "node:url";

const taskctlCliPath = fileURLToPath(new URL("../cli/taskctl.mjs", import.meta.url));

const AUTOMATION_OPERATIONS = new Set(["ensure-active", "pause", "list", "apply-policy"]);
const INTERVAL_MINUTES = new Set([5, 10, 15, 30, 60]);
const HOST_REQUEST_FIELDS = new Set([
  "id",
  "action",
  "requestId",
  "operation",
  "taskboardProjectId",
  "codexProjectId",
  "codexProjectKind",
  "codexHostId",
  "projectName",
  "workspacePath",
  "remoteProjects",
  "skillPath",
  "automationId",
  "enabledByUser",
  "quotaAware",
  "intervalMinutes",
  "model",
  "reasoningEffort",
  "effectiveWorkerProfile",
]);

const EFFECTIVE_WORKER_PROFILE_SOURCES = new Set(["worker-reported", "fallback"]);

export function parseTaskboardAutomationHostRequest(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  if (Object.keys(value).some((field) => !HOST_REQUEST_FIELDS.has(field))) return null;
  if (value.action !== "automation") return null;
  if (!validIdentifier(value.id, 80) || !validIdentifier(value.requestId, 100)) return null;
  if (!AUTOMATION_OPERATIONS.has(value.operation)) return null;
  if (!validProjectId(value.taskboardProjectId)) return null;
  if (!validText(value.codexProjectId, 256) || !validText(value.projectName, 200)) return null;
  const codexProjectKind = value.codexProjectKind ?? "local";
  const codexHostId = value.codexHostId ?? "local";
  if (codexProjectKind !== "local" && codexProjectKind !== "remote") return null;
  if (!validText(codexHostId, 256)) return null;
  if (codexProjectKind === "local" && codexHostId !== "local") return null;
  if (codexProjectKind === "remote" && codexHostId === "local") return null;
  if (!validAbsolutePath(value.workspacePath) || !validAbsolutePath(value.skillPath)) return null;
  const remoteProjects = value.remoteProjects === undefined ? [] : value.remoteProjects;
  if (
    !Array.isArray(remoteProjects)
    || remoteProjects.some((project) => (
      !project
      || typeof project !== "object"
      || Array.isArray(project)
      || Object.keys(project).some((field) => ![
        "codexProjectId",
        "codexProjectKind",
        "codexHostId",
        "workspacePath",
      ].includes(field))
      || !validText(project.codexProjectId, 256)
      || project.codexProjectKind !== "remote"
      || project.codexHostId !== codexHostId
      || !validAbsolutePath(project.workspacePath)
    ))
    || (codexProjectKind === "local" && remoteProjects.length > 0)
  ) return null;
  if (!INTERVAL_MINUTES.has(value.intervalMinutes)) return null;
  if (!validText(value.model, 256) || !validText(value.reasoningEffort, 100)) return null;
  if (value.automationId !== undefined && !validText(value.automationId, 256)) return null;
  const effectiveWorkerProfile = value.effectiveWorkerProfile === undefined
    ? undefined
    : parseEffectiveWorkerProfile(value.effectiveWorkerProfile);
  if (value.effectiveWorkerProfile !== undefined && !effectiveWorkerProfile) return null;
  if (typeof value.enabledByUser !== "boolean" || typeof value.quotaAware !== "boolean") return null;

  return {
    id: value.id,
    action: "automation",
    requestId: value.requestId,
    operation: value.operation,
    taskboardProjectId: value.taskboardProjectId,
    codexProjectId: value.codexProjectId,
    codexProjectKind,
    codexHostId,
    projectName: value.projectName,
    workspacePath: value.workspacePath,
    ...(value.remoteProjects === undefined ? {} : { remoteProjects }),
    skillPath: value.skillPath,
    ...(value.automationId === undefined ? {} : { automationId: value.automationId }),
    enabledByUser: value.enabledByUser,
    quotaAware: value.quotaAware,
    intervalMinutes: value.intervalMinutes,
    model: value.model,
    reasoningEffort: value.reasoningEffort,
    ...(effectiveWorkerProfile ? { effectiveWorkerProfile } : {}),
  };
}

export function resolveTaskboardWorkerProfile({
  projectPreset,
  existingWorkerProfile,
  fallbackProfile,
  hasExistingThreadBinding = false,
}) {
  if (hasExistingThreadBinding) {
    return validWorkerProfile(existingWorkerProfile)
      ? {
          ...existingWorkerProfile,
          source: "existing-worker",
          inherited: false,
          verified: true,
        }
      : {
          model: null,
          reasoningEffort: null,
          source: "unverified",
          inherited: false,
          verified: false,
        };
  }
  if (validWorkerProfile(projectPreset)) {
    return {
      ...projectPreset,
      source: "project-preset",
      inherited: true,
      verified: false,
    };
  }
  if (validWorkerProfile(fallbackProfile)) {
    return {
      ...fallbackProfile,
      source: "fallback",
      inherited: false,
      verified: false,
    };
  }
  return {
    model: null,
    reasoningEffort: null,
    source: "unverified",
    inherited: false,
    verified: false,
  };
}

export function buildTaskboardWorkerCreateOptions(profile) {
  if (!profile || (profile.source !== "project-preset" && profile.source !== "fallback")) {
    return null;
  }
  if (!validWorkerProfile(profile)) return null;
  return {
    model: profile.model,
    thinking: profile.reasoningEffort,
  };
}

export function buildTaskboardAutomationName(request) {
  return `Taskboard 自動認領 · ${request.taskboardProjectId}`;
}

export function buildTaskboardAutomationPrompt(request) {
  const taskctlCommand = buildTaskctlCommand(request);
  const remoteProject = request.codexProjectKind === "remote";
  const remoteProjects = request.remoteProjects ?? [];
  const workerProfile = resolveTaskboardWorkerProfile({
    projectPreset: {
      model: request.model,
      reasoningEffort: request.reasoningEffort,
    },
  });
  const workerCreateOptions = buildTaskboardWorkerCreateOptions(workerProfile);
  const workerCreateInstruction = workerCreateOptions
    ? `call Codex create_thread exactly once with model=${JSON.stringify(workerCreateOptions.model)} and thinking=${JSON.stringify(workerCreateOptions.thinking)}. Do not omit either option and do not rely on the create_thread default.`
    : "use the established Codex default create_thread options and record PROFILE_SOURCE=fallback; do not claim inheritance";
  const profileInstructions = [
    `MODEL / REASONING INHERITANCE CONTRACT: The PROJECT AUTOMATION PRESET for this run is model=${JSON.stringify(request.model)} and reasoning=${JSON.stringify(request.reasoningEffort)}. This project preset is not proof of an effective worker profile. For every new unbound issue, create at most one worker thread and ${workerCreateInstruction} Record the EFFECTIVE WORKER PROFILE separately from the worker/runtime response; never report the project preset as worker evidence.`,
    "For an existing complete binding or rework, reuse the saved thread and preserve its effective model and reasoning. Use only send_message_to_thread with the saved threadId and hostId; omit model and thinking, and never create a replacement thread.",
    "A project preset change applies only to future unbound issues. It must not rewrite an existing task binding, worker thread, model, or reasoning level. A new task created after the change uses the current preset values.",
    "If a preset is missing or invalid, use the established Codex fallback path and record PROFILE_SOURCE=fallback. Fallback values are not inherited preset evidence; make the fallback visible in the result. Never silently replace an explicit reasoning preset with medium.",
    "When a worker profile is reported, distinguish PROJECT_AUTOMATION_PRESET from EFFECTIVE_WORKER_PROFILE in the Taskboard evidence. If no worker/runtime profile is returned, report EFFECTIVE_WORKER_PROFILE=UNVERIFIED rather than inferring it.",
  ];
  const executionInstructions = remoteProject
    ? [
        `This automation runs only as a local Taskboard controller; implementation must be delegated to a Codex SSH remote project. The imported project's base identity is projectId=${JSON.stringify(request.codexProjectId)}, hostId=${JSON.stringify(request.codexHostId)}, workspacePath=${JSON.stringify(request.workspacePath)}. Exact remote-project mappings currently available on the same saved host are ${JSON.stringify(remoteProjects)}. Do not modify project files in this local automation session.`,
        "From the returned todo list, select only issues whose dependencies are complete: relations.blockedBy must be empty, or every dependency must have status exactly done. Todo issues without dependencies remain eligible. If every todo is blocked by an unfinished dependency, end this run without pausing the automation or creating/opening a task session.",
        "Process only one eligible todo per run. First use issue get for the latest issue content and comment list for all comments. Use the description and latest comments to decide whether work may start; if they say to wait, not to execute yet, or not to start now, skip and report without changing state. Comments may also contain rework requested after an earlier completion.",
        "After issue get and comment list, run issue get again before any state move and recheck that relations.blockedBy is empty or every dependency status is exactly done. If eligibility changed, skip and end without changing state or pausing the automation.",
        "First inspect issue get fields projectId, version, status, archivedAt, threadId, and threadBinding. A complete threadBinding contains threadId, codexProjectId, codexProjectKind, codexHostId, and workspacePath; it is the only valid target for all later send, wait, and state writes for that issue. The current automation project and host are only initial targets for unbound issues and must never replace an existing binding. A threadId without a complete threadBinding is a legacy local binding that may only be opened by the UI: use comment add to record that the automation cannot verify its project and host, then use the first read's version as --if-version and --binding-thread-id to move the issue to blocked while preserving the threadId. Stop on conflict. Do not send, create, or overwrite that binding.",
        `For an unbound issue, resolve actualTarget from the exact remote-project mappings above. If developmentContext.type is worktree, keep only an item with codexProjectKind="remote", codexHostId=${JSON.stringify(request.codexHostId)}, and workspacePath exactly equal to developmentContext.path; exactly one match is required, and its own codexProjectId, codexHostId, and workspacePath must be used. With zero or multiple matches, use comment add to record “target SSH worktree is not mapped”, end this run, and do not claim, create, or write the base project binding. Without a worktree, actualTarget may be the base identity above, but it must still exist in the exact mapping. Never fall back to the base root, local, project name, another host, or another host's same path.`,
        "After confirming that work may start, only an unbound, unarchived todo may be moved to in_progress before reading code, downloading attachments, analyzing, or implementing. The local controller must use the just-read version and must pass --binding-thread-id, --binding-codex-project-id, --binding-codex-project-kind, --binding-codex-host-id, and --binding-workspace-path for a complete binding. For a previously bound issue, do not move it to in_progress until the old-session send/stale decision is complete; the stale-clear sequence is explicitly described below. For an unbound issue, pass --clear-binding-thread so the controller's CODEX_THREAD_ID is never written as the issue binding. On success, record task.version as ownedVersion, task.projectId as ownedProjectId, and the current binding. Every later issue move in this run must explicitly pass --if-version ownedVersion and all five binding fields; update ownedVersion from each successful response. Never omit --if-version and let taskctl read a version implicitly. Do not continue before the write succeeds. The local controller alone performs all claim, comment, and state writes; never ask the remote session to run taskctl.",
        "If a stale version causes a conflict, rerun issue get and comment list. Retry once with the newest version only if the issue is still an eligible todo, its binding identity is unchanged, it is unarchived, and its description and latest comments are unchanged. If it is claimed, bound, changed in status or requirements, archived, affected by a service or permanent API error, or the retry fails, skip the issue, end, and report. Never take over or retry in a loop.",
        "For an issue with a complete threadBinding, use only its saved threadId and codexHostId with Codex send_message_to_thread. After send succeeds, run issue get once and confirm projectId is unchanged, the issue is unarchived, status is still todo, and the complete threadBinding exactly matches the saved binding. Then the local controller uses that latest version, the complete old binding, and --if-version to move it to in_progress, passing all five binding fields and recording task.version as ownedVersion. Continue with the existing Codex wait_threads, result comment, and in_review path; do not end the run after the claim. Stop on a 409 and never overwrite with a newly read version. Confirm stale only when the old-session tool explicitly returns a terminal NOT_FOUND or CLOSED result. Timeout, network failure, temporary Codex-host unavailability, and Taskboard service unavailable are not stale: preserve the binding and end the run without guessing, clearing, creating, or taking over. If the issue is already in_progress, active, archived, or its status or binding changed, stop and do not create a replacement session. Only an unbound issue may use Codex create_thread for a remote task; target must be {type:\"project\",projectId:actualTarget.codexProjectId,environment:{type:\"local\"}}, and the initial identity must use actualTarget's projectId, kind=\"remote\", hostId, and workspacePath. The remote-session instruction must include the issue identifier, title, full description, all comments, and development context; state that the remote session must not run taskctl and must return changes, validation, execution result, and remaining risks.",
        "After confirming the old session is stale, first use comment add to preserve history and pass --thread-id plus the complete old binding fields --binding-thread-id, --binding-codex-project-id, --binding-codex-project-kind, --binding-codex-host-id, and --binding-workspace-path. After the comment succeeds, use the same issue-get version with issue move --status todo --clear-binding-thread --if-version. Stop if the comment or clear fails; do not claim. Then run issue get only once. Enter the unbound claim/create path only if projectId is unchanged, the issue is unarchived, status is still todo, threadId is empty, and threadBinding is empty.",
        "Treat the remote worker as confirmed only when send_message_to_thread succeeds or create_thread returns a remote threadId. If create_thread fails for an unbound issue, use comment add to record the failing tool and error, then use ownedVersion, explicit --if-version, and --clear-binding-thread to move the current issue back to todo and end. On 409, another controller changed the issue; stop and never reread a new version to overwrite it. This compensation applies only to the issue claimed in this run; do not scan or take over other in_progress issues.",
        "After create_thread returns a remote task, use ownedVersion and explicit --if-version to move the issue to in_progress again, saving a complete binding with the returned threadId and actualTarget's projectId, kind=\"remote\", hostId, and workspacePath. Update ownedVersion and the run binding from the successful response. If the response is lost or uncertain, allow only one issue get; continue only when projectId equals ownedProjectId, the issue is unarchived, status is this run's in_progress, and threadBinding is empty or exactly matches the run's five-field binding. An identical binding means the previous save succeeded; an empty binding may be retried once with the checked version; a different binding or any other changed check means exit without writing. If binding persistence is confirmed to have failed, use comment add to record the failure and remote threadId, then move the issue to blocked with ownedVersion, explicit --if-version, and the same complete binding. Stop on 409 and never dispatch again.",
        "For Codex wait_threads, target the saved threadBinding.threadId and threadBinding.codexHostId. If wait_threads fails, or the remote session explicitly needs user input or cannot continue, use comment add to record the reason and move the issue to blocked with ownedVersion, explicit --if-version, and the complete saved binding; stop on 409. When the remote session completes, use comment add to record changes, validation, execution result, and remaining risks, then move the issue to in_review with ownedVersion, explicit --if-version, and the complete saved binding. Every issue move after worker confirmation must pass the complete remote binding; never mark unfinished work in_review.",
      ]
    : [
        "From the returned todo list, select only issues whose dependencies are complete: relations.blockedBy must be empty, or every dependency must have status exactly done. Todo issues without dependencies remain eligible. If every todo is blocked by an unfinished dependency, end this run without pausing the automation or creating/opening a task session.",
        "Process only one eligible todo per run. First use issue get for the latest issue content and comment list for all comments. Use the description and latest comments to decide whether work may start; if they say to wait, not to execute yet, or not to start now, skip and report without changing state. Comments may also contain rework requested after an earlier completion.",
        "After issue get and comment list, run issue get again before any state move and recheck that relations.blockedBy is empty or every dependency status is exactly done. If eligibility changed, skip and end without changing state or pausing the automation.",
        `After confirming that work may start, only an issue with both threadId and threadBinding empty and still an unarchived todo may be claimed before reading code, downloading attachments, analyzing, or implementing. Move it to in_progress with the just-read version and explicitly pass --binding-thread-id "$CODEX_THREAD_ID", --binding-codex-project-id ${JSON.stringify(request.codexProjectId)}, --binding-codex-project-kind "local", --binding-codex-host-id ${JSON.stringify(request.codexHostId)}, and --binding-workspace-path ${JSON.stringify(request.workspacePath)} to write the complete current-automation binding once. Record task.version as ownedVersion and do not continue before the write succeeds. Handle issues with a complete or legacy local binding under the existing-session rules first; never claim an issue already bound to another session or taken by another agent. Every later issue move must explicitly pass ownedVersion and all five complete binding fields, then update ownedVersion from the successful response.`,
        "If a stale version causes a conflict, rerun issue get and comment list. Retry once with the newest version only if the issue is still an eligible unbound todo, unarchived, and its description and latest comments are unchanged. If it is claimed, bound, changed in status or requirements, archived, affected by a service or permanent API error, or the retry fails, skip the issue, end, and report. Never take over or retry in a loop.",
        `If the first issue get returns a complete threadBinding, the issue is bound to an existing session: do not claim it in the current automation session; use only the saved threadId and codexHostId with Codex send_message_to_thread. Preserve the binding after a successful send and end this run. Confirm stale only when the tool explicitly returns a terminal NOT_FOUND or CLOSED result indicating that the session does not exist or is closed. Timeout, network failure, temporary Codex-host unavailability, and Taskboard service unavailable preserve the binding and end the run; never guess stale. After confirming stale, use comment add with --thread-id and the complete old binding to preserve history, then use the same issue-get version to run issue move --status todo --clear-binding-thread --if-version. Run issue get only once afterward; continue in the current automation session only when the issue is still an unarchived todo and both threadId and threadBinding are empty. Stop on an in_progress, active, archived, changed-status, changed-binding, or 409 condition; never take over. If issue get returns a threadId without a complete threadBinding, it is a legacy local binding: call Codex list_threads with limit=50, merge pinnedThreads and threads, and find the exact threadId. Treat it as verifiable only when exactly one kind=\"codex\" entry has projectId=${JSON.stringify(request.codexProjectId)}, hostId=${JSON.stringify(request.codexHostId)}, and cwd=${JSON.stringify(request.workspacePath)}. Upgrade it in place with issue move --status todo --if-version using the latest issue version and the old threadId plus the five local binding fields. After a successful upgrade, send only to that old threadId and hostId, then end this run for the old session to continue under the latest issue requirements. If no thread is found, multiple entries match, or any field differs, do not migrate or send; use comment add to record the actual mismatch, then use the first read's version with --if-version and --binding-thread-id to move the issue to blocked. Stop on an upgrade 409 and never overwrite with a new version. If no threadId exists, process the issue as unbound.`,
        "If an issue is bound to a branch or worktree, execute it in that bound development context so agents do not modify the same workspace concurrently.",
        "After execution and validation, first use comment add to record changes, validation, execution result, and remaining risks. Then use ownedVersion, explicit --if-version, and the complete binding saved at claim time to move the issue to in_review; update ownedVersion after success. Never omit binding, downgrade a complete binding to legacy local, or mark the issue done directly.",
      ];
  return [
    `[$manage-taskboard](${request.skillPath}) e-taskboard checks the Taskboard project “${request.projectName}” every ${request.intervalMinutes} minutes (project ID: ${request.taskboardProjectId}; project directory: ${request.workspacePath}).`,
    `Use the complete command prefix ${taskctlCommand} for every taskctl operation in this run. Do not use taskctl from PATH.`,
    `At the start, run ${taskctlCommand} issue list --project ${request.taskboardProjectId} --status todo --json. If there is no todo, end immediately; the Taskboard host will pause this automation. Do not create or open a new task session.`,
    ...profileInstructions,
    ...executionInstructions,
    `After processing or handing off an issue, run ${taskctlCommand} issue list --project ${request.taskboardProjectId} --status todo --json` + ". If there is no todo, end immediately; the Taskboard host will pause this automation and prevent a later empty session from being created.",
  ].join("\n");
}

function buildTaskctlCommand(request) {
  const command = `${shellQuote(process.execPath)} ${shellQuote(taskctlCliPath)}`;
  const runtimeFilePath = process.env.CODEX_TASKBOARD_RUNTIME_FILE;
  return runtimeFilePath
    ? `${command} --runtime-file ${shellQuote(runtimeFilePath)}`
    : command;
}

function shellQuote(value) {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

export function buildTaskboardAutomationSpec(request) {
  return {
    kind: "cron",
    name: buildTaskboardAutomationName(request),
    prompt: buildTaskboardAutomationPrompt(request),
    projectId: request.codexProjectKind === "remote" ? null : request.codexProjectId,
    executionEnvironment: "local",
    localEnvironmentConfigPath: null,
    model: request.model,
    reasoningEffort: request.reasoningEffort,
    rrule: `RRULE:FREQ=MINUTELY;INTERVAL=${request.intervalMinutes}`,
  };
}

export function taskboardAutomationPolicyOperation(request, {
  explicit,
  hasTodo,
  previousQuotaState,
  quotaState,
  currentStatus,
}) {
  if (!request.enabledByUser) return "pause";
  if (hasTodo === false) return "pause";
  if (
    !explicit
    && currentStatus === "PAUSED"
    && (!request.quotaAware || previousQuotaState === "available")
  ) return "list";
  if (request.quotaAware && quotaState !== "available") return "pause";
  if (
    explicit
    || currentStatus === undefined
    || (request.quotaAware && previousQuotaState !== "available")
  ) return "ensure-active";
  return "ensure-active";
}

export async function reconcileTaskboardAutomation(request, rpc) {
  const listed = await rpc("list-automations", {});
  const items = Array.isArray(listed?.items) ? listed.items : [];
  const name = buildTaskboardAutomationName(request);
  const matchingItems = items.filter((item) => item?.name === name);

  if (request.operation === "list") {
    return { items: matchingItems.map(sanitizeAutomation).filter(Boolean) };
  }

  const existing = (
    request.automationId
      ? matchingItems.find((item) => item?.id === request.automationId)
      : null
  ) ?? matchingItems[0];
  const spec = buildTaskboardAutomationSpec(request);

  if (request.operation === "pause") {
    if (!existing) return { error: "not-found" };
    if (automationMatchesSpec(existing, spec, "PAUSED")) return { item: existing };
    return rpc("automation-update", { ...spec, id: existing.id, status: "PAUSED" });
  }

  if (request.operation !== "ensure-active") {
    throw new Error(`Unsupported automation operation: ${request.operation}`);
  }
  if (existing) {
    if (automationMatchesSpec(existing, spec, "ACTIVE")) return { item: existing };
    return rpc("automation-update", {
      ...spec,
      id: existing.id,
      status: "ACTIVE",
    });
  }
  return rpc("automation-create", spec);
}

function sanitizeAutomation(item) {
  if (
    !validText(item?.id, 256)
    || (item.status !== "ACTIVE" && item.status !== "PAUSED")
    || !validText(item.model, 256)
    || !validText(item.reasoningEffort, 100)
    || !validRrule(item.rrule)
  ) return null;
  return {
    id: item.id,
    status: item.status,
    model: item.model,
    reasoningEffort: item.reasoningEffort,
    rrule: item.rrule,
    ...(parseEffectiveWorkerProfile(item.effectiveWorkerProfile)
      ? { effectiveWorkerProfile: parseEffectiveWorkerProfile(item.effectiveWorkerProfile) }
      : {}),
    ...(
      item.nextRunAt === null || Number.isFinite(item.nextRunAt)
        ? { nextRunAt: item.nextRunAt }
        : {}
    ),
  };
}

function parseEffectiveWorkerProfile(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const allowedFields = new Set(["model", "reasoningEffort", "source"]);
  if (Object.keys(value).some((field) => !allowedFields.has(field))) return null;
  if (!validWorkerProfile(value) || !EFFECTIVE_WORKER_PROFILE_SOURCES.has(value.source)) return null;
  return {
    model: value.model,
    reasoningEffort: value.reasoningEffort,
    source: value.source,
  };
}

function validWorkerProfile(value) {
  return Boolean(
    value
    && typeof value === "object"
    && !Array.isArray(value)
    && validText(value.model, 256)
    && validText(value.reasoningEffort, 100),
  );
}

function validRrule(value) {
  return typeof value === "string"
    && /^RRULE:FREQ=MINUTELY;INTERVAL=(5|10|15|30|60)$/.test(value);
}

function automationMatchesSpec(item, spec, status) {
  return item?.status === status
    && Object.entries(spec).every(([field, value]) => (
      field === "projectId"
        ? (item.projectId ?? item.target?.projectId ?? null) === value
        : item[field] === value
    ));
}

function validIdentifier(value, maxLength) {
  return typeof value === "string"
    && value.length > 0
    && value.length <= maxLength
    && /^[a-z0-9-]+$/i.test(value);
}

function validProjectId(value) {
  return typeof value === "string"
    && value.length > 0
    && value.length <= 128
    && /^[a-z0-9._-]+$/i.test(value);
}

function validText(value, maxLength) {
  return typeof value === "string"
    && value.trim() === value
    && value.length > 0
    && value.length <= maxLength
    && !/[\u0000-\u001f\u007f]/.test(value);
}

function validAbsolutePath(value) {
  return validText(value, 2_048)
    && (path.posix.isAbsolute(value) || path.win32.isAbsolute(value));
}
