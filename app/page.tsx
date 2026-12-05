import Link from "next/link";
import PublicFrame, { Arrow } from "@/components/PublicFrame";

export default function Home() {
  return (
    <PublicFrame page="home">
      <section className="ps-home">
        <div className="ps-home-intro">
          <p className="ps-kicker">AI-assisted design</p>
          <h1 className="ps-display">
            From a brief to a <em>working prototype.</em>
          </h1>
          <p className="ps-lede">
            Bring a rough idea. Answer three questions shaped by your brief and see how your answers
            become requirements and an interface you can try.
          </p>
          <div className="ps-actions">
            <Link href="/trial" className="ps-button">
              Try your own brief <Arrow />
            </Link>
            <Link href="/demo" className="ps-link">
              Explore an example <Arrow />
            </Link>
          </div>
          <p className="ps-note">One guided trial. No account needed.</p>
        </div>
        <Link href="/demo" className="ps-exhibit" aria-label="Explore the Focus Room prepared example">
          <div className="ps-proof">
            <div className="ps-proof-caption">
              <span>Prepared example</span>
              <span>Focus Room</span>
            </div>
            <div className="ps-specimen" aria-hidden="true">
              <div className="ps-specimen-name">
                <span className="ps-mini-mark" />
                focus room
              </div>
              <strong>
                Make room for
                <br />
                good work.
              </strong>
              <div className="ps-meter-detail">
                <span>Daily progress</span>
                <span>1 of 3 complete</span>
              </div>
              <div className="ps-meter">
                <i />
              </div>
              <div className="ps-mini-task completed">
                <i>✓</i>
                <span>Plan the launch</span>
              </div>
              <div className="ps-mini-task">
                <i />
                <span>Draft the story</span>
              </div>
              <div className="ps-mini-task">
                <i />
                <span>Make time to explore</span>
              </div>
            </div>
          </div>
          <div className="ps-exhibit-caption">
            <span>A daily planner for creative work</span>
            <Arrow />
          </div>
        </Link>
      </section>
      <section className="ps-home-trace" aria-labelledby="home-trace">
        <div>
          <p className="ps-kicker">Inside the example</p>
          <h2 className="ps-heading" id="home-trace">
            How an answer shapes the design.
          </h2>
        </div>
        <div className="ps-trace-quote">
          <p className="ps-label">One answer</p>
          <blockquote>
            “Choose three priorities. Keep the list short and make completed work visible.”
          </blockquote>
        </div>
        <div className="ps-trace-result">
          <p className="ps-label">Its requirement</p>
          <p>Show three priorities with reversible completion controls.</p>
        </div>
      </section>
    </PublicFrame>
  );
}
