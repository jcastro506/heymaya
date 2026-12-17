/* global MayaMarks */
const studies = [
  ["fold", "Folded m", "The last stroke turns into a reply. A small slice of coral picks out the cut."],
  ["splice", "Splice", "Two replies meet along a diagonal. The gap between them is the cut from one shot to the next."],
  ["wren", "Wren", "A quiet companion in profile. A sliver of open space shapes the wing."],
];

function preview([id, title, caption], index, mode) {
  const { mark, lockup, icon } = MayaMarks;
  const lead = mode === "reverse" ? "reverse" : mode;
  const tiny = (size, ink) => '<span style="--size:' + size + 'px">' + mark(id, ink) + "</span>";
  const arrow =
    '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 10h13m-5-5 5 5-5 5" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8"/></svg>';
  return [
    "<article>",
    '<div class="title"><span class="caption">0' + (index + 1) + "</span><h2>" + title + "</h2></div>",
    '<p class="intro">' + caption + "</p>",
    '<figure class="study" aria-label="' + title + ' vector">' + mark(id, lead) + "</figure>",
    '<div class="sizes" aria-label="Single-color at 16, 24 and 40 pixels">',
    '<div class="positive">' + [16, 24, 40].map((n) => tiny(n, "mono")).join("") + "</div>",
    '<div class="negative">' + [16, 24, 40].map((n) => tiny(n, "white")).join("") + "</div>",
    "</div>",
    '<figure class="masthead" aria-label="Website header">',
    '<div class="lockup ' +
      id +
      '">' +
      lockup(id, lead) +
      '</div><span class="mock-button">I have an invite ' +
      arrow +
      "</span></figure>",
    '<figure class="homescreen" aria-label="iPhone Home Screen and widget">',
    '<div class="app"><div class="app-icon">' + icon(id, mode) + "</div><span>Maya</span></div>",
    '<div class="widget"><div class="tile"><div class="tile-top">' + mark(id, lead) + "<b>Next shoot</b></div>",
    "<strong>4:30 <small>PM</small></strong><p>Iced coffee routine</p><span>10 min · Hands only</span></div><span>Maya</span></div>",
    "</figure>",
    '<figure class="messages" aria-label="Messages contact">',
    '<div class="avatar">' + mark(id, lead) + "</div>",
    "<div><b>Maya</b><p>cut on the first swirl. save the full pour for the end.</p></div>",
    "<small>9:41 AM</small>",
    "</figure>",
    '<div class="exports"><a href="#" download="maya-' + id + '.svg" data-id="' + id + '" data-art="mark">Mark</a>',
    '<a href="#" download="maya-' + id + '-lockup.svg" data-id="' + id + '" data-art="lockup">Lockup</a>',
    '<a href="#" download="maya-' + id + '-app.svg" data-id="' + id + '" data-art="icon">App icon</a>',
    '<span class="caption">SVG</span></div>',
    "</article>",
  ].join("");
}
const board = document.getElementById("studies");
function repaint(mode = "color") {
  document.body.dataset.look = mode;
  board.innerHTML = studies.map((study, index) => preview(study, index, mode)).join("");
  for (const link of board.querySelectorAll("[data-art]")) {
    const { id, art } = link.dataset;
    link.href = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(MayaMarks[art](id, mode));
  }
  for (const control of document.querySelectorAll("button[data-look]")) {
    control.setAttribute("aria-pressed", String(control.dataset.look === mode));
  }
}
document.querySelector("fieldset").addEventListener("click", ({ target }) => {
  if (target.dataset.look) repaint(target.dataset.look);
});
repaint();
