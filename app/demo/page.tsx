"use client";

import { useState } from "react";
import PublicFrame from "@/components/PublicFrame";
import LivePreview from "@/components/LivePreview";
import { samplePrompt, sampleTree, sampleRequirements, sampleVersions } from "@/lib/demo";
import { previewDocument } from "@/lib/preview-document";
import type { QANode } from "@/types";

const tabs = ["Questions", "Requirements", "Prototype", "Code"] as const;

function flatten(nodes: QANode[], parent?: number): { node: QANode; parent?: number }[] {
  return nodes.flatMap((node) => [{ node, parent }, ...flatten(node.children, node.questionNumber)]);
}
const questions = flatten(sampleTree.children).sort(
  (a, b) => a.node.questionNumber! - b.node.questionNumber!,
);

function download(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function Demo() {
  const [tab, setTab] = useState<(typeof tabs)[number]>("Questions");
  const [versionId, setVersionId] = useState("sample-v2");
  const version = sampleVersions.find((item) => item.id === versionId)!;
  return (
    <PublicFrame page="demo">
      <header className="ps-intro">
        <p className="ps-kicker">Prepared example · Focus Room</p>
        <h1 className="ps-display">A little room to focus</h1>
        <p className="ps-lede">
          Follow a daily planner from its first question to the working interface. Explore the decisions,
          compare two versions, or take the code with you.
        </p>
      </header>
      <section className="ps-prompt">
        <h2 className="ps-label">The design prompt</h2>
        <p>{samplePrompt}</p>
      </section>
      <div role="tablist" aria-label="Explore the example" className="ps-tabs">
        {tabs.map((label, index) => (
          <button
            key={label}
            role="tab"
            id={`tab-${label}`}
            aria-selected={tab === label}
            aria-controls={`panel-${label}`}
            tabIndex={tab === label ? 0 : -1}
            onKeyDown={(event) => {
              const next = {
                ArrowRight: (index + 1) % tabs.length,
                ArrowLeft: (index + tabs.length - 1) % tabs.length,
                Home: 0,
                End: tabs.length - 1,
              }[event.key];
              if (next !== undefined) {
                event.preventDefault();
                setTab(tabs[next]);
                document.getElementById(`tab-${tabs[next]}`)?.focus();
              }
            }}
            onClick={() => setTab(label)}
          >
            {label}
          </button>
        ))}
      </div>
      <section
        role="tabpanel"
        id={`panel-${tab}`}
        aria-labelledby={`tab-${tab}`}
        className="ps-demo-panel"
      >
        {tab === "Questions" && (
          <div className="ps-sheet ps-demo-questions">
            <h2 className="ps-subtitle">The interview</h2>
            <ol>
              {questions.map(({ node, parent }) => (
                <li className="ps-record" key={node.id}>
                  <span className="ps-step-num">Q{node.questionNumber}</span>
                  <div>
                    {parent && <p className="ps-label">Follow-up to Q{parent}</p>}
                    <strong>{node.question}</strong>
                    <p>{node.answer}</p>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        )}
        {tab === "Requirements" && (
          <div className="ps-sheet ps-demo-questions">
            <div className="ps-panel-header">
              <h2 className="ps-subtitle">Design requirements</h2>
              <button
                className="ps-textlink"
                onClick={() =>
                  download(
                    "focus-room-requirements.json",
                    JSON.stringify(sampleRequirements, null, 2),
                    "application/json",
                  )
                }
              >
                Download requirements
              </button>
            </div>
            <ul className="ps-requirements">
              {Object.values(sampleRequirements.categories).map((category) => (
                <li key={category.title}>
                  <h3 className="font-semibold">{category.title}</h3>
                  {category.requirements.map((requirement) => {
                    const source = questions.find(
                      ({ node }) => node.id === requirement.sourceDetails?.questionId,
                    )?.node;
                    return (
                      <div key={requirement.id}>
                        <p>{requirement.text}</p>
                        {source && (
                          <details className="ps-source">
                            <summary>Read answer {source.questionNumber}</summary>
                            <blockquote>
                              <strong>{source.question}</strong>
                              {source.answer}
                            </blockquote>
                          </details>
                        )}
                      </div>
                    );
                  })}
                </li>
              ))}
            </ul>
          </div>
        )}
        {(tab === "Prototype" || tab === "Code") && (
          <>
            <div className="ps-demo-controls">
              <label>
                Prototype version
                <select value={versionId} onChange={(event) => setVersionId(event.target.value)}>
                  {sampleVersions.map((item) => (
                    <option value={item.id} key={item.id}>
                      {item.name}
                    </option>
                  ))}
                </select>
              </label>
              <div className="ps-downloads">
                <button
                  className="ps-textlink"
                  onClick={() =>
                    download(`focus-room-${version.id}.tsx`, version.mockupData.code, "text/plain")
                  }
                >
                  Download code
                </button>
                <button
                  className="ps-textlink"
                  onClick={() =>
                    download(
                      `focus-room-${version.id}.html`,
                      previewDocument(version.mockupData.code, version.mockupData.colorScheme),
                      "text/html",
                    )
                  }
                >
                  Download HTML
                </button>
              </div>
            </div>
            <p className="ps-caption">
              {version.mockupData.features.join(" · ")}. Downloaded previews need an internet connection.
            </p>
            {tab === "Prototype" ? (
              <div className="ps-preview-box">
                <LivePreview key={version.id} {...version.mockupData} />
              </div>
            ) : (
              <pre className="ps-code">
                <code>{version.mockupData.code}</code>
              </pre>
            )}
          </>
        )}
      </section>
    </PublicFrame>
  );
}
