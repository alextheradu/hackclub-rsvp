// hackclub.rsvp embed. Usage:
// <script src="https://hackclub.rsvp/widget.js" data-event="my-slug" async></script>
// Renders a card after the script tag. RSVPing happens in a small window on
// hackclub.rsvp, which handles sign-in and the event's questions, then tells
// this page how it went. The card fires that as a "hackclub-rsvp" event:
// document.addEventListener("hackclub-rsvp", function (e) {
//   e.detail; // { event: "my-slug", status: "confirmed" }
// });
// status is "confirmed", "waitlisted" or "cancelled". It comes from the
// visitor's browser, so check with the API before giving anything out.
(function () {
  var script = document.currentScript;
  if (!script) return;
  var slug = script.getAttribute("data-event") || "";
  var origin = new URL(script.src).origin;

  var host = document.createElement("div");
  host.className = "hackclub-rsvp";
  script.after(host);
  var root = host.attachShadow({ mode: "open" });

  var event = null;
  var popup = null;
  // What the window last told us. Unknown until then, even for people who
  // RSVPed before: this page can't see who is looking.
  var status = null;

  var CSS =
    ":host{all:initial;display:block;font:15px/1.45 system-ui,-apple-system,sans-serif;color:#f5f5f7}" +
    ".card{box-sizing:border-box;max-width:420px;padding:18px 20px;border-radius:14px;background:#17171c;border:1px solid #2a2a33}" +
    "img{display:block;width:auto;max-width:160px;height:40px;margin:0 0 12px;border-radius:6px;object-fit:contain;object-position:left center}" +
    "h2{margin:0 0 4px;font-size:18px;line-height:1.3}" +
    "p{margin:0 0 12px;color:#a1a1aa}" +
    "a.btn{display:inline-block;padding:9px 16px;border-radius:999px;background:oklch(0.64 0.21 15);color:#fff;font-weight:600;text-decoration:none}" +
    "a.btn:hover{background:oklch(0.69 0.21 15)}" +
    "a.btn:focus-visible{outline:2px solid #fff;outline-offset:2px}" +
    ".muted{display:inline-block;padding:9px 0;color:#a1a1aa;font-weight:600}" +
    ".mine{margin-right:14px;font-weight:700}" +
    ".confirmed{color:oklch(0.8 0.14 165)}.waitlisted{color:oklch(0.85 0.15 90)}" +
    "a.muted:focus-visible{outline:2px solid #fff;outline-offset:2px}" +
    ".foot{margin:12px 0 0;font-size:12px}.foot a{color:inherit}";

  function el(tag, attrs, text) {
    var node = document.createElement(tag);
    for (var key in attrs) node.setAttribute(key, attrs[key]);
    if (text) node.textContent = text;
    return node;
  }

  function render(children) {
    var card = el("div", { class: "card" });
    children.forEach(function (child) {
      if (child) card.append(child);
    });
    root.replaceChildren(el("style", {}, CSS), card);
  }

  function when(iso, event) {
    if (!iso) return null;
    try {
      return new Intl.DateTimeFormat(undefined, {
        month: "short",
        day: "numeric",
        year: "numeric",
        hour: "numeric",
        minute: "2-digit",
        timeZoneName: "short",
        timeZone: event.timezone,
      }).format(new Date(iso));
    } catch {
      return new Date(iso).toLocaleString();
    }
  }

  // Opens the event over this page. Without a window (blocked, or a new tab
  // was asked for) it stays an ordinary link to the event page.
  function rsvpLink(className, label) {
    var a = el(
      "a",
      { class: className, href: event.url, target: "_blank", rel: "noopener" },
      label,
    );
    a.addEventListener("click", function (click) {
      if (click.ctrlKey || click.metaKey || click.shiftKey) return;
      if (popup && !popup.closed) {
        click.preventDefault();
        popup.focus();
        return;
      }
      var left = screenX + (outerWidth - 480) / 2;
      var top = screenY + (outerHeight - 720) / 2;
      popup = window.open(
        // A sub-RSVP is "program.sub" here and /e/program/sub there.
        origin +
          "/e/" +
          slug.split(".").map(encodeURIComponent).join("/") +
          "?from=" +
          encodeURIComponent(location.origin),
        "",
        "popup,width=480,height=720,left=" + left + ",top=" + top,
      );
      if (popup) click.preventDefault();
    });
    return a;
  }

  function action() {
    var a = event.availability;
    if (a.status === "cancelled")
      return [el("span", { class: "muted" }, "Event cancelled")];
    if (status === "confirmed" || status === "waitlisted")
      return [
        el(
          "span",
          { class: "mine " + status, role: "status" },
          status === "confirmed" ? "You're going" : "You're on the waitlist",
        ),
        rsvpLink("muted", "Change RSVP"),
      ];
    if (a.status === "closed")
      return [el("span", { class: "muted" }, "RSVPs closed")];
    if (a.status === "not_open")
      return [
        el(
          "span",
          { class: "muted" },
          "RSVPs open " + when(event.rsvps_open_at, event),
        ),
      ];
    return [
      rsvpLink("btn", a.status === "full" ? "Join the waitlist" : "RSVP"),
    ];
  }

  function details() {
    var parts = [when(event.starts_at, event), event.location];
    var a = event.availability;
    if (a.status === "open" && a.spots_left !== null) {
      parts.push(
        a.spots_left === 1 ? "1 spot left" : a.spots_left + " spots left",
      );
    }
    if (a.status === "full") parts.push("Full");
    var text = parts.filter(Boolean).join(" · ");
    return text ? el("p", {}, text) : null;
  }

  // Only our own messages reach the page, never a browser's network error.
  function shown(message) {
    return Object.assign(new Error(message), { shown: true });
  }

  function draw() {
    var foot = el("p", { class: "foot" });
    foot.append(
      "RSVPs by ",
      el(
        "a",
        { href: origin, target: "_blank", rel: "noopener" },
        "hackclub.rsvp",
      ),
    );
    var logo = event.logo_url && el("img", { src: event.logo_url, alt: "" });
    var focused = root.activeElement;
    render(
      [logo, el("h2", {}, event.title), details()].concat(action(), [foot]),
    );
    var link = focused && root.querySelector("a");
    if (link) link.focus({ preventScroll: true });
  }

  function load() {
    return fetch(origin + "/api/v1/events/" + encodeURIComponent(slug))
      .then(function (res) {
        if (res.status === 404) throw shown("No event called " + slug + ".");
        if (!res.ok) throw shown("Couldn't load this event.");
        return res.json();
      })
      .then(function (body) {
        event = body.event;
        draw();
      });
  }

  render([el("p", {}, "Loading…")]);
  load().catch(function (error) {
    var message =
      error && error.shown ? error.message : "Couldn't load this event.";
    render([el("p", {}, message)]);
  });

  // Only the window's own page on hackclub.rsvp can send from that origin, and
  // it only answers the page that opened it.
  addEventListener("message", function (message) {
    var data = message.data;
    if (message.origin !== origin || !event || !data) return;
    if (data.type !== "hackclub-rsvp" || data.event !== slug) return;
    status = data.status;
    draw();
    host.dispatchEvent(
      new CustomEvent("hackclub-rsvp", {
        bubbles: true,
        detail: { event: slug, status: status },
      }),
    );
    // For the spots left. The card is already right without it.
    load().catch(function () {});
  });
})();
