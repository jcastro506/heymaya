/** A fictional inquiry, never a public listing or a contact form. These
 * unnamed, standalone controls deliberately have no submission path,
 * storage, send action, mailto link or analytics. They work without JS. */
function SamplePitch() {
  return (
    <details className="sample-pitch">
      <summary>
        <svg
          aria-hidden="true"
          width="23"
          height="23"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <rect x="2.5" y="4.5" width="19" height="15" rx="3.2" />
          <path d="m3.7 6 7 6a2 2 0 0 0 2.6 0l7-6" />
        </svg>
        Try editing the pitch
      </summary>
      <p id="sample-info" className="fine">
        This example stays on the page. Nothing is sent. Leave out private details.
      </p>
      <label>
        Sample subject
        <input
          type="text"
          defaultValue="A hands-only cold brew video"
          maxLength={120}
          aria-describedby="sample-info"
          spellCheck={false}
          autoComplete="off"
          autoCorrect="off"
        />
      </label>
      <label>
        Sample email
        <textarea
          rows={7}
          defaultValue={
            "Hi! I make short coffee videos. I’d open on a curl of milk in your cold brew, cut back to the ice and let the full pour play.\n\nAre you commissioning videos? If so, what’s the brief, what’s your budget and where would you use the clip?"
          }
          maxLength={600}
          aria-describedby="sample-info"
          spellCheck={false}
          autoComplete="off"
          autoCorrect="off"
        />
      </label>
    </details>
  );
}

function CoffeeStamp() {
  return (
    <svg className="coffee-stamp" aria-hidden="true" viewBox="0 0 120 132" fill="none">
      <rect
        x="5"
        y="5"
        width="110"
        height="122"
        fill="#ffe7ae"
        stroke="#ffe7ae"
        strokeDasharray="8 5"
        strokeWidth="7"
      />
      <rect x="14" y="14" width="92" height="104" rx="2" stroke="#80502a" strokeWidth="1.8" />
      <path d="M23 26h11m51 0h11M23 106h11m51 0h11" stroke="#86542e" strokeWidth="2" strokeLinecap="round" />
      <ellipse cx="63" cy="92" rx="31" ry="6" fill="#e1b568" />
      <path d="M80 51h9c14 0 12 23-4 23h-8" stroke="#2b5647" strokeWidth="7" />
      <path d="M28 48h54v16c0 18-10 28-26 28-18 0-28-10-28-28Z" fill="#2e604e" />
      <ellipse cx="55" cy="48" rx="27" ry="5.5" fill="#769474" />
      <ellipse cx="55" cy="49" rx="23" ry="3.7" fill="#693a29" />
      <path d="M33 55q0 19 6 22" stroke="#8abc98" strokeWidth="2" strokeLinecap="round" />
      <path d="M51 37c7-6-9-13 1-18m9 18c-5-6 7-8 2-14" stroke="#b56340" strokeWidth="2.6" strokeLinecap="round" />
      <path d="M57 66c-10-10-18 4 0 14 18-10 9-24 0-14" fill="#ffd599" />
      <path d="M23 91h67" stroke="#824633" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

export function Opportunity() {
  return (
    <section id="opportunities" className="opportunity-band" aria-labelledby="opportunity-title">
      <div className="site-width opportunities">
        <div className="opportunity-copy">
          <p className="site-label">Brand opportunities</p>
          <h2 id="opportunity-title">Find brands that fit your videos.</h2>
          <p>
            Your first clip can be a sample. That coffee video shows how you’d film a product, even if your following is
            small.
          </p>
          <p>
            Pick a topic in Deals. Maya checks selected official program pages, explains the match and flags what’s
            still unknown. Check once or weekly. Results stay in the app.
          </p>
          <p>
            When a brand invites email, you can edit a pitch and open it in your mail app, including Gmail if it’s your
            default. <strong>You decide whether to send.</strong> Maya doesn’t need your inbox.
          </p>
        </div>
        <article className="opportunity-card" aria-label="Fictional example of a brand opportunity">
          <div className="lead-title">
            <p className="site-label">Fictional example</p>
            <h3>A cold brew roaster</h3>
            <p className="lead-kind">Cold inquiry</p>
            <CoffeeStamp />
          </div>
          <dl>
            <dt>Why it fits</dt>
            <dd>
              You picked Food &amp; recipes. Your hands-only pour shows the color change when milk hits cold brew.
            </dd>
            <dt>Public contact</dt>
            <dd>The roaster’s creator page invites email inquiries with a video sample.</dd>
            <dt>Check first</dt>
            <dd>No confirmed brief or budget. Ask who qualifies and where they’d use your video.</dd>
          </dl>
          <SamplePitch />
        </article>
      </div>
    </section>
  );
}
