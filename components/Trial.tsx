"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { TRIAL_ANSWER_LIMIT, TRIAL_BRIEF_LIMIT, type TrialState } from "@/lib/trial-types";
import LivePreview from "./LivePreview";
import { Arrow } from "./PublicFrame";

type Submission = { step: number; brief?: string; answer?: string; attempt?: 1 };
type Session = {
  trialId: string;
  draft: string;
  state?: TrialState;
  pending?: Submission;
  terminal?: "failed" | "expired";
};
type Job = { session: Session; mode: "submit" | "status" };
type Issue = { text: string; retry?: "submit" | "status" };

const storageKey = "protosynthetic.publicTrial.v1";
const terminalMessages = {
  failed:
    "The model couldn’t finish this trial. You can start again with your original brief or explore the prepared example.",
  expired:
    "This trial has expired on the server. You can start again with your original brief or explore the prepared example.",
};

function History({ state, result = false }: { state: TrialState; result?: boolean }) {
  return (
    <div>
      <div className="ps-record">
        <p className="ps-label">Original brief</p>
        <p>{state.brief}</p>
      </div>
      {state.turns.map(
        (turn, index) =>
          turn.answer && (
            <div
              key={index}
              id={result ? `answer-${index + 1}` : undefined}
              tabIndex={result ? -1 : undefined}
              className="ps-record"
            >
              <p className="ps-label">Answer {index + 1}</p>
              <strong>{turn.question}</strong>
              <p>{turn.answer}</p>
            </div>
          ),
      )}
    </div>
  );
}

function TrialResult({ state, restart }: { state: TrialState; restart: () => void }) {
  const result = state.result!;
  return (
    <>
      <header className="ps-intro">
        <p className="ps-kicker">Completed trial</p>
        <h1 className="ps-display" id="trial-heading" tabIndex={-1}>
          {result.title}
        </h1>
        <p className="ps-lede">
          Try your prototype, then trace its requirements back to the answers that shaped it.
        </p>
        <div className="ps-actions">
          <a className="ps-button" href="#trial-prototype">
            Try the prototype <Arrow />
          </a>
          <a className="ps-link" href="#trial-requirements">
            Read the requirements <span aria-hidden="true">↓</span>
          </a>
        </div>
      </header>
      <div className="ps-workbench">
        <section id="trial-prototype" tabIndex={-1} aria-labelledby="prototype-heading">
          <div className="ps-panel-header">
            <h2 className="ps-subtitle" id="prototype-heading">
              Interactive prototype
            </h2>
          </div>
          <div className="ps-preview-box">
            <LivePreview code={result.code} trial />
          </div>
        </section>
        <section id="trial-requirements" tabIndex={-1} aria-labelledby="requirements-heading">
          <h2 className="ps-subtitle" id="requirements-heading">
            Design requirements
          </h2>
          <ol className="ps-requirements">
            {result.requirements.map((item, index) => (
              <li key={index}>
                <p>{item.text}</p>
                <a className="ps-textlink" href={`#answer-${item.questionNumber}`}>
                  Read answer {item.questionNumber} <span aria-hidden="true">↓</span>
                </a>
              </li>
            ))}
          </ol>
        </section>
      </div>
      <section className="ps-results ps-sheet" aria-labelledby="history-heading">
        <h2 id="history-heading" className="ps-subtitle">
          Your brief and answers
        </h2>
        <History state={state} result />
      </section>
      <div className="ps-results">
        <button type="button" className="ps-textlink" onClick={restart}>
          Start a new trial
        </button>
        <p className="ps-caption">
          Starting again replaces this browser’s saved result with an editable copy of your brief.
        </p>
      </div>
    </>
  );
}

export default function Trial({ provider }: { provider: string }) {
  const [session, setSession] = useState<Session | null>(null);
  const [job, setJob] = useState<Job | null>(null);
  const [issue, setIssue] = useState<Issue | null>(null);
  const [storageAvailable, setStorageAvailable] = useState(true);
  const focusNext = useRef(false);
  const requestActive = useRef(false);

  const save = useCallback((value: Session) => {
    setSession(value);
    try {
      localStorage.setItem(storageKey, JSON.stringify(value));
    } catch {
      setStorageAvailable(false);
    }
  }, []);

  useEffect(() => {
    let saved: Session | null = null;
    try {
      const raw = localStorage.getItem(storageKey);
      if (raw) {
        const value = JSON.parse(raw) as Session;
        if (typeof value?.trialId === "string" && typeof value.draft === "string") saved = value;
      }
    } catch {
      setStorageAvailable(false);
    }
    const current = saved ?? { trialId: crypto.randomUUID(), draft: "" };
    setSession(current);
    if (current.pending) {
      requestActive.current = true;
      setJob({ session: current, mode: "status" });
    }
  }, []);

  useEffect(() => {
    if (!job) return;
    const current = job.session;
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const started = Date.now();

    function stop(problem: Issue | null) {
      setIssue(problem);
      requestActive.current = false;
      setJob(null);
    }
    async function request(mode: Job["mode"]) {
      try {
        const response = await fetch("/api/trial", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            trialId: current.trialId,
            ...(mode === "status" ? { action: "status" } : current.pending),
          }),
          signal: AbortSignal.any([abort.signal, AbortSignal.timeout(180_000)]),
        });
        const data = await response.json();
        if (abort.signal.aborted) return;
        if (response.status === 202) {
          if (Date.now() - started > 155_000) {
            stop({
              text: "Generation is taking longer than usual. Check for the result when you’re ready.",
              retry: "status",
            });
          } else {
            timer = setTimeout(() => void request("status"), 2200);
          }
          return;
        }
        if (response.status === 200) {
          const state = data as TrialState;
          // An unchanged state on recovery means the submission never reached the server.
          if (
            mode === "status" &&
            current.pending &&
            !state.result &&
            state.turns.length === current.pending.step
          ) {
            save({ ...current, state });
            stop({ text: "Your answer is ready to send. Continue when you’re ready.", retry: "submit" });
            return;
          }
          save({ trialId: current.trialId, draft: "", state });
          focusNext.current = true;
          stop(null);
          return;
        }
        if (data.code === "CONFLICT" && mode === "submit") {
          await request("status");
          return;
        }
        if (data.code === "GENERATION_FAILED") {
          if (data.nextAttempt === 1 && current.pending) {
            save({ ...current, pending: { ...current.pending, attempt: 1 } });
            stop({
              text: "The model couldn’t finish this step. You can retry it once using the same answer.",
              retry: "submit",
            });
          } else {
            save({ ...current, pending: undefined, terminal: "failed" });
            stop(null);
          }
        } else if (
          data.code === "NOT_FOUND" &&
          current.pending?.step === 0 &&
          !current.pending.attempt
        ) {
          stop({ text: "Your brief is ready to send. Continue when you’re ready.", retry: "submit" });
        } else if (data.code === "BUDGET_LIMIT") {
          stop({
            text: "The public trial has reached its generation budget. You can explore the complete example below or try this step again later.",
            retry: "submit",
          });
        } else if (data.code === "RATE_LIMIT") {
          stop({
            text: data.error || "The public trial is busy. Wait a little before trying again.",
            retry: "submit",
          });
        } else if (data.code === "UNAVAILABLE") {
          stop({
            text: "Live generation is unavailable right now. Your input is here for a later retry. The prepared example is available below.",
            retry: data.retrySameStep === true && current.pending ? "submit" : mode,
          });
        } else if (data.code === "INVALID_INPUT") {
          save({ ...current, pending: undefined });
          stop({ text: data.error || "Check your input and send it again." });
        } else if (data.code === "NOT_FOUND") {
          save({ ...current, pending: undefined, terminal: "expired" });
          stop(null);
        } else {
          stop({
            text: data.error || "We couldn’t confirm this step. Check its status to continue.",
            retry: "status",
          });
        }
      } catch {
        if (!abort.signal.aborted)
          stop({
            text: "We couldn’t reach the trial. Check your connection, then check this step’s status.",
            retry: "status",
          });
      }
    }
    void request(job.mode);
    return () => {
      abort.abort();
      clearTimeout(timer);
    };
  }, [job, save]);

  useEffect(() => {
    if (!job && focusNext.current) {
      focusNext.current = false;
      document.getElementById("trial-heading")?.focus();
    }
  }, [job]);

  const state = session?.state;
  const step = state?.turns.length ?? 0;
  const max = step === 0 ? TRIAL_BRIEF_LIMIT : TRIAL_ANSWER_LIMIT;
  function start(current: Session, mode: Job["mode"]) {
    if (requestActive.current) return;
    requestActive.current = true;
    setIssue(null);
    setJob({ session: current, mode });
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    if (
      !session ||
      requestActive.current ||
      !session.draft.trim() ||
      session.pending ||
      session.terminal
    )
      return;
    const text = session.draft.trim();
    const pending: Submission = step === 0 ? { step: 0, brief: text } : { step, answer: text };
    const current = { ...session, pending };
    save(current);
    start(current, "submit");
  }
  function restart() {
    if (!session || requestActive.current) return;
    save({ trialId: crypto.randomUUID(), draft: state?.brief ?? session.draft });
    setIssue(null);
    requestAnimationFrame(() => document.getElementById("trial-input")?.focus());
  }
  if (state?.result) return <TrialResult state={state} restart={restart} />;
  const message = session?.terminal ? terminalMessages[session.terminal] : issue?.text;
  return (
    <>
      <header className="ps-intro">
        <p className="ps-kicker">Live trial</p>
        <h1 className="ps-display">Shape your own idea.</h1>
        <p className="ps-lede">
          Start with a brief. Three questions turn it into a set of requirements and an interactive
          prototype.
        </p>
      </header>
      <div className="ps-workbench">
        <div className="ps-sheet">
          {!session ? (
            <p role="status">Opening your trial…</p>
          ) : (
            <>
              <p className="ps-label">{step ? `Question ${step} of 3` : "The brief"}</p>
              <h2 className="ps-question" id="trial-heading" tabIndex={-1}>
                {state?.turns.at(-1)?.question ?? "What would you like to build?"}
              </h2>
              <form onSubmit={submit}>
                <label className="ps-input-label" htmlFor="trial-input">
                  {step ? "Your answer" : "Your design brief"}
                </label>
                <textarea
                  id="trial-input"
                  className="ps-input"
                  maxLength={max}
                  required
                  value={session.draft}
                  readOnly={!!session.pending || !!session.terminal || !!job}
                  aria-describedby="trial-counter"
                  placeholder={
                    step
                      ? "Describe what would work for the people using it…"
                      : "For example, a tool that helps a neighborhood book club pick its next read."
                  }
                  onChange={(event) => save({ ...session, draft: event.target.value })}
                />
                <div className="ps-form-bottom">
                  <span className="ps-count" id="trial-counter">
                    {session.draft.length} / {max} characters
                  </span>
                  {issue?.retry && !job ? (
                    <button
                      type="button"
                      className="ps-button"
                      onClick={() => start(session, issue.retry!)}
                    >
                      {issue.retry === "status" ? "Check status" : "Retry this step"} <Arrow />
                    </button>
                  ) : (
                    !session.terminal &&
                    (!session.pending || job) && (
                      <button
                        type="submit"
                        className="ps-button"
                        disabled={!!job || !session.draft.trim()}
                      >
                        {job
                          ? "Working…"
                          : step === 3
                            ? "Build my prototype"
                            : step
                              ? "Send answer"
                              : "Start the interview"}{" "}
                        <Arrow />
                      </button>
                    )
                  )}
                </div>
              </form>
              {step === 0 && (
                <p className="ps-privacy">
                  Submitting sends your brief and answers to {provider}. The trial server keeps a copy
                  for seven days after your latest submission.
                </p>
              )}
              {job && (
                <p role="status" className="ps-message">
                  {job.mode === "status"
                    ? "Checking the saved step…"
                    : step === 3
                      ? "Building your prototype and linking its requirements to your answers…"
                      : "Reading your input and preparing the next question…"}
                </p>
              )}
              {message && (
                <div role="alert" className="ps-message">
                  <p>{message}</p>
                  <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2">
                    {session.terminal && (
                      <button type="button" className="ps-button" onClick={restart}>
                        Start a new trial <Arrow />
                      </button>
                    )}
                    <Link href="/demo" className="ps-textlink">
                      Explore the prepared example <Arrow />
                    </Link>
                  </div>
                </div>
              )}
              {state && (
                <details className="ps-transcript">
                  <summary>Your brief and previous answers</summary>
                  <History state={state} />
                </details>
              )}
            </>
          )}
        </div>
        <aside className="ps-rail" aria-label="Trial progress">
          <h2 className="ps-rail-title">Your trial</h2>
          <ol>
            {["Write a brief", "Answer three questions", "Try your prototype"].map((label, index) => (
              <li
                className="ps-step"
                key={label}
                aria-current={index === (step ? 1 : 0) ? "step" : undefined}
              >
                <span className="ps-step-num" aria-hidden="true">
                  {index === 0 && step ? "✓" : `0${index + 1}`}
                </span>
                {label}
              </li>
            ))}
          </ol>
          <p className="ps-caption">
            {storageAvailable
              ? "Your draft and progress save in this browser. Return here to pick up where you left off."
              : "Browser storage is unavailable. Keep this tab open to hold your progress."}
          </p>
        </aside>
      </div>
    </>
  );
}
