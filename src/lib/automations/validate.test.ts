import { describe, expect, it } from "vitest";
import {
  validateStepsForActivation,
  validateTriggerForActivation,
} from "./validate";

describe("validateStepsForActivation", () => {
  it("rejects empty or missing step lists", () => {
    expect(validateStepsForActivation([])).toEqual([
      { path: "steps", message: "active automations need at least one step" },
    ]);
    expect(
      validateStepsForActivation(undefined as unknown as never[]),
    ).toEqual([
      { path: "steps", message: "active automations need at least one step" },
    ]);
  });

  it("passes a fully-populated step set", () => {
    const issues = validateStepsForActivation([
      { step_type: "send_message", step_config: { text: "hi" } },
      {
        step_type: "wait",
        step_config: { amount: 5, unit: "minutes" },
      },
      { step_type: "add_tag", step_config: { tag_id: "tag-uuid" } },
      { step_type: "close_conversation", step_config: {} },
    ]);
    expect(issues).toEqual([]);
  });

  it("flags every required field that is missing", () => {
    const issues = validateStepsForActivation([
      { step_type: "send_message", step_config: { text: "  " } },
      { step_type: "send_template", step_config: {} },
      { step_type: "add_tag", step_config: { tag_id: "" } },
    ]);
    expect(issues.map((i) => i.path)).toEqual([
      "steps[0].text",
      "steps[1].template_name",
      "steps[2].tag_id",
    ]);
  });

  it("checks wait amount and unit boundaries", () => {
    const issues = validateStepsForActivation([
      { step_type: "wait", step_config: { amount: 0, unit: "minutes" } },
      { step_type: "wait", step_config: { amount: 5, unit: "seconds" } },
      { step_type: "wait", step_config: { amount: -1, unit: "hours" } },
      {
        step_type: "wait",
        step_config: { amount: Number.POSITIVE_INFINITY, unit: "days" },
      },
    ]);
    expect(issues.map((i) => i.path)).toEqual([
      "steps[0].amount",
      "steps[1].unit",
      "steps[2].amount",
      "steps[3].amount",
    ]);
  });

  it("validates webhook URLs", () => {
    const good = validateStepsForActivation([
      {
        step_type: "send_webhook",
        step_config: { url: "https://hooks.example.com/in" },
      },
    ]);
    expect(good).toEqual([]);

    const noUrl = validateStepsForActivation([
      { step_type: "send_webhook", step_config: {} },
    ]);
    expect(noUrl.map((i) => i.message)).toContain("webhook URL is required");

    const wrongProtocol = validateStepsForActivation([
      {
        step_type: "send_webhook",
        step_config: { url: "ftp://files.example.com" },
      },
    ]);
    expect(wrongProtocol.map((i) => i.message)).toContain(
      "webhook URL must use http or https",
    );

    const garbage = validateStepsForActivation([
      { step_type: "send_webhook", step_config: { url: "not a url" } },
    ]);
    expect(garbage.map((i) => i.message)).toContain(
      "webhook URL is not a valid URL",
    );
  });

  it("validates assign_conversation only when mode is 'specific'", () => {
    const roundRobinNoAgent = validateStepsForActivation([
      {
        step_type: "assign_conversation",
        step_config: { mode: "round_robin" },
      },
    ]);
    expect(roundRobinNoAgent).toEqual([]);

    const specificMissingAgent = validateStepsForActivation([
      { step_type: "assign_conversation", step_config: { mode: "specific" } },
    ]);
    expect(specificMissingAgent.map((i) => i.path)).toEqual([
      "steps[0].agent_id",
    ]);
  });

  it("flags create_deal when required fields are missing", () => {
    const issues = validateStepsForActivation([
      { step_type: "create_deal", step_config: {} },
    ]);
    expect(issues.map((i) => i.path).sort()).toEqual([
      "steps[0].pipeline_id",
      "steps[0].stage_id",
      "steps[0].title",
    ]);
  });

  it("validates send_buttons / send_list interactive payloads", () => {
    const good = validateStepsForActivation([
      {
        step_type: "send_buttons",
        step_config: {
          kind: "buttons",
          body: "Pick one",
          buttons: [{ id: "yes", title: "Yes" }],
        },
      },
    ]);
    expect(good).toEqual([]);

    const tooMany = validateStepsForActivation([
      {
        step_type: "send_buttons",
        step_config: {
          kind: "buttons",
          body: "Pick one",
          buttons: [
            { id: "a", title: "A" },
            { id: "b", title: "B" },
            { id: "c", title: "C" },
            { id: "d", title: "D" },
          ],
        },
      },
    ]);
    expect(tooMany.map((i) => i.path)).toEqual(["steps[0].interactive"]);
  });

  it("flags update_contact_field when field or value is missing", () => {
    const issues = validateStepsForActivation([
      { step_type: "update_contact_field", step_config: { field: "name" } },
      {
        step_type: "update_contact_field",
        step_config: { field: "", value: "x" },
      },
    ]);
    expect(issues.map((i) => i.path)).toEqual([
      "steps[0].value",
      "steps[1].field",
    ]);
  });

  it("asks for what an alert, a task and a template's blanks say", () => {
    const issues = validateStepsForActivation([
      { step_type: "notify_team", step_config: { text: " " } },
      { step_type: "create_task", step_config: { days: 2 } },
      { step_type: "send_template", step_config: { template_name: "q", variables: { 1: "{{ contact.name }}", 2: "" } } },
      { step_type: "create_task", step_config: { title: "Llamar" } },
    ]);
    expect(issues.map((i) => i.path)).toEqual(["steps[0].text", "steps[1].title", "steps[2].variables"]);
  });

  it("recursively walks condition branches with stable dot-paths", () => {
    const issues = validateStepsForActivation([
      {
        step_type: "condition",
        step_config: { subject: "tag", operand: "vip" },
        branches: {
          yes: [{ step_type: "add_tag", step_config: { tag_id: "" } }],
          no: [
            {
              step_type: "send_message",
              step_config: { text: "" },
            },
          ],
        },
      },
    ]);
    expect(issues.map((i) => i.path)).toEqual([
      "steps[0].yes.steps[0].tag_id",
      "steps[0].no.steps[0].text",
    ]);
  });

  it("reports an issue for unknown step types", () => {
    const issues = validateStepsForActivation([
      { step_type: "do_a_barrel_roll", step_config: {} },
    ]);
    expect(issues).toEqual([
      { path: "steps[0]", message: "unknown step type: do_a_barrel_roll" },
    ]);
  });

  it("flags condition subject/operand independently", () => {
    const issues = validateStepsForActivation([
      { step_type: "condition", step_config: {} },
    ]);
    expect(issues.map((i) => i.path).sort()).toEqual([
      "steps[0].operand",
      "steps[0].subject",
    ]);
  });

  const condition = (step_config: Record<string, unknown>) =>
    validateStepsForActivation([{ step_type: "condition", step_config }]).map((i) => i.path);

  it("requires a value, not an operand, for message_content", () => {
    expect(condition({ subject: "message_content", operand: "contains", value: "" })).toEqual([
      "steps[0].value",
    ]);
    expect(condition({ subject: "message_content", value: "pricing" })).toEqual([]);
  });

  it("requires both field and value for contact_field", () => {
    expect(condition({ subject: "contact_field", operand: "email", value: " " })).toEqual([
      "steps[0].value",
    ]);
    expect(condition({ subject: "contact_field", operand: "email", value: "a@b.co" })).toEqual([]);
  });

  it("rejects an unknown time zone on time_of_day but accepts legacy rows without one", () => {
    expect(condition({ subject: "time_of_day", operand: "18:00-09:00", timezone: "Mars/Base" }))
      .toEqual(["steps[0].timezone"]);
    expect(condition({ subject: "time_of_day", operand: "18:00-09:00", timezone: "Europe/Vilnius" }))
      .toEqual([]);
    expect(condition({ subject: "time_of_day", operand: "18:00-09:00" })).toEqual([]);
  });
});

describe("validateTriggerForActivation", () => {
  it("accepts a valid keyword_match config", () => {
    expect(
      validateTriggerForActivation("keyword_match", {
        keywords: ["hello", "hi"],
        match_type: "exact",
      }),
    ).toEqual([]);
  });

  it("rejects keyword_match with empty keyword array", () => {
    const issues = validateTriggerForActivation("keyword_match", {
      keywords: [],
      match_type: "exact",
    });
    expect(issues.map((i) => i.path)).toContain("trigger.keywords");
  });

  it("rejects keyword_match with whitespace-only entries", () => {
    const issues = validateTriggerForActivation("keyword_match", {
      keywords: ["hi", "   "],
      match_type: "contains",
    });
    expect(issues.map((i) => i.message)).toContain(
      "keywords cannot be empty strings",
    );
  });

  it("rejects keyword_match with an unknown match_type", () => {
    const issues = validateTriggerForActivation("keyword_match", {
      keywords: ["hi"],
      match_type: "fuzzy",
    });
    expect(issues.map((i) => i.path)).toContain("trigger.match_type");
  });

  it("accepts keyword_match with a missing match_type (defaults to contains)", () => {
    expect(
      validateTriggerForActivation("keyword_match", { keywords: ["hi"] }),
    ).toEqual([]);
  });

  it("accepts the word match_type (issue #409)", () => {
    // Activation validation has to stay in step with the engine and the
    // builder's dropdown — an automation the UI can save must not be
    // rejected on activation.
    expect(
      validateTriggerForActivation("keyword_match", {
        keywords: ["hi"],
        match_type: "word",
      }),
    ).toEqual([]);
  });

  it("requires schedule on time_based triggers", () => {
    expect(validateTriggerForActivation("time_based", {})).toEqual([
      { path: "trigger.schedule", message: "schedule is required" },
    ]);
    expect(
      validateTriggerForActivation("time_based", { schedule: "0 9 * * *" }),
    ).toEqual([]);
  });

  it("requires a stage the path has on stage_reached triggers", () => {
    expect(validateTriggerForActivation("stage_reached", { phase: "quoted" })).toEqual([]);
    for (const config of [{}, { phase: "won" }]) {
      expect(validateTriggerForActivation("stage_reached", config).map((i) => i.path)).toEqual(["trigger.phase"]);
    }
  });

  it("requires tag_id on tag_added triggers", () => {
    expect(validateTriggerForActivation("tag_added", {})).toEqual([
      { path: "trigger.tag_id", message: "tag is required" },
    ]);
    expect(
      validateTriggerForActivation("tag_added", { tag_id: "tag-uuid" }),
    ).toEqual([]);
  });

  it("requires reply_ids on interactive_reply triggers", () => {
    expect(validateTriggerForActivation("interactive_reply", {})).toEqual([
      { path: "trigger.reply_ids", message: "at least one reply id is required" },
    ]);
    expect(
      validateTriggerForActivation("interactive_reply", { reply_ids: ["yes", "no"] }),
    ).toEqual([]);
    const empties = validateTriggerForActivation("interactive_reply", {
      reply_ids: ["yes", "  "],
    });
    expect(empties.map((i) => i.message)).toContain(
      "reply ids cannot be empty strings",
    );
  });

  it("does not flag unknown trigger types (handled elsewhere)", () => {
    expect(validateTriggerForActivation("some_future_trigger", {})).toEqual([]);
  });
});

describe("sequence rules and waits counted from the start", () => {
  const paths = (issues: { path: string }[]) => issues.map((i) => i.path);

  it("accepts a wait counted from the start and refuses any other anchor", () => {
    expect(
      validateStepsForActivation([
        { step_type: "wait", step_config: { amount: 3, unit: "hours", from: "start" } },
      ]),
    ).toEqual([]);
    expect(
      paths(
        validateStepsForActivation([
          { step_type: "wait", step_config: { amount: 3, unit: "hours", from: "yesterday" } },
        ]),
      ),
    ).toEqual(["steps[0].from"]);
  });

  it("accepts a full set of rules on any trigger", () => {
    const rules = {
      stop_on_reply: true,
      stop_on_human: true,
      open_question_only: true,
      service_window_only: true,
      skip_tag_ids: ["t1"],
      skip_stage_ids: ["s1", "s2"],
      hours: "09:00-20:30",
      timezone: "America/Santiago",
    };
    expect(validateTriggerForActivation("new_message_received", { rules })).toEqual([]);
    expect(validateTriggerForActivation("tag_added", { tag_id: "t1", rules })).toEqual([]);
    expect(
      validateTriggerForActivation("keyword_match", {
        keywords: ["precio"],
        match_type: "contains",
        rules,
      }),
    ).toEqual([]);
  });

  it("has nothing to say about an automation without rules", () => {
    expect(validateTriggerForActivation("new_message_received", {})).toEqual([]);
    expect(validateTriggerForActivation("new_message_received", { rules: null })).toEqual([]);
  });

  it("refuses hours it could not keep, instead of silently sending at any hour", () => {
    for (const hours of ["9-20", "09:00-", "09:00-09:00", "25:00-26:00"]) {
      expect(
        paths(
          validateTriggerForActivation("new_message_received", {
            rules: { hours, timezone: "America/Santiago" },
          }),
        ),
      ).toEqual(["trigger.rules.hours"]);
    }
  });

  it("refuses hours without a real time zone", () => {
    expect(
      paths(validateTriggerForActivation("new_message_received", { rules: { hours: "09:00-20:30" } })),
    ).toEqual(["trigger.rules.timezone"]);
    expect(
      paths(
        validateTriggerForActivation("new_message_received", {
          rules: { hours: "09:00-20:30", timezone: "Mars/Olympus" },
        }),
      ),
    ).toEqual(["trigger.rules.timezone"]);
  });

  it("refuses rules that are not an object, and id lists that are not lists of ids", () => {
    expect(paths(validateTriggerForActivation("new_message_received", { rules: "on" }))).toEqual([
      "trigger.rules",
    ]);
    expect(paths(validateTriggerForActivation("new_message_received", { rules: [] }))).toEqual([
      "trigger.rules",
    ]);
    expect(
      paths(
        validateTriggerForActivation("new_message_received", {
          rules: { skip_tag_ids: "t1", skip_stage_ids: ["s1", ""] },
        }),
      ),
    ).toEqual(["trigger.rules.skip_tag_ids", "trigger.rules.skip_stage_ids"]);
    expect(
      paths(
        validateTriggerForActivation("new_message_received", {
          rules: { skip_tag_ids: Array.from({ length: 21 }, (_, i) => `t${i}`) },
        }),
      ),
    ).toEqual(["trigger.rules.skip_tag_ids"]);
  });

  it("still reports the trigger's own problems next to the rules'", () => {
    expect(
      paths(
        validateTriggerForActivation("keyword_match", {
          keywords: [],
          rules: { hours: "nope", timezone: "America/Santiago" },
        }),
      ),
    ).toEqual(["trigger.keywords", "trigger.rules.hours"]);
  });
});
