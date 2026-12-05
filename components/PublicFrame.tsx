import Link from "next/link";
import type { ReactNode } from "react";
import "./public-space.css";

export function Arrow() {
  return (
    <span aria-hidden="true" className="ps-arrow">
      →
    </span>
  );
}

export default function PublicFrame({
  page,
  children,
}: {
  page: "home" | "trial" | "demo";
  children: ReactNode;
}) {
  return (
    <div className="ps-space">
      <a className="ps-skip" href="#main-content">
        Skip to content
      </a>
      <header className="ps-nav ps-wrap">
        <Link href="/" className="ps-brand">
          <span className="ps-mark" aria-hidden="true" />
          Protosynthetic
        </Link>
        <nav aria-label="Main navigation">
          <Link href="/demo" aria-current={page === "demo" ? "page" : undefined}>
            Example
          </Link>
          <Link href="/trial" aria-current={page === "trial" ? "page" : undefined}>
            Try a brief
          </Link>
        </nav>
      </header>
      <main id="main-content" className="ps-wrap">
        {children}
      </main>
      <footer className="ps-footer ps-wrap">
        <span>Designed and built by Jack Crawford</span>
        <Link href="/create">
          Private editor <span aria-hidden="true">↗</span>
        </Link>
      </footer>
    </div>
  );
}
