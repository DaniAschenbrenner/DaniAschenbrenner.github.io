/**
 * A picture of your win, to send to friends: your general's head (or the
 * sword, if you haven't chosen one), your name and what you won with.
 */
import { HEADS } from "./heads.js?v=a8bbc89";

const W = 1080, H = 1350, INK = "#f5f2ef";

const load = (src) => new Promise((ok, no) => {
  const i = new Image();
  i.onload = () => ok(i);
  i.onerror = no;
  i.src = src;
});

export async function winPicture({ name, score, icon }) {
  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  const g = c.getContext("2d");
  const light = g.createRadialGradient(W / 2, 480, 60, W / 2, 560, 900);
  light.addColorStop(0, "#3a2f27");
  light.addColorStop(1, "#1d1a19");
  g.fillStyle = light;
  g.fillRect(0, 0, W, H);
  g.fillStyle = INK;
  g.textAlign = "center";
  await Promise.all(["700 90px 'Mila Script Sans'", "300 40px 'DM Sans'"].map((f) => document.fonts?.load?.(f))).catch(() => {});

  const logo = await load("assets/brand/logo.webp").catch(() => null);
  const mark = (w, y) => { if (logo) g.drawImage(logo, (W - w) / 2, y, w, w * logo.height / logo.width); };
  if (icon && HEADS[icon]) {
    mark(300, 1130);
    const { box: [x, y, size], d } = HEADS[icon];
    const k = 460 / size;
    g.save();
    g.translate(W / 2 - 230, 150);
    g.scale(k, k);
    g.translate(-x, -y);
    g.fill(new Path2D(d));
    g.restore();
  } else mark(680, 230);

  const text = (words, y, size, font, most = 900) => {
    let px = size;
    do { g.font = font.replace("$", px); px -= 4; } while (g.measureText(words).width > most && px > 30);
    g.fillText(words, W / 2, y);
  };
  g.letterSpacing = "10px";
  text(name.toUpperCase(), 770, 84, "700 $px 'Mila Script Sans', sans-serif");
  g.letterSpacing = "2px";
  text("won Napoleon’s Game with", 855, 42, "300 $px 'DM Sans', sans-serif");
  g.letterSpacing = "0px";
  text(score, 1030, 150, "700 $px 'Mila Script Sans', sans-serif");
  return new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error("no picture"))), "image/png"));
}

/** The phone's own share sheet, or the picture saved where there is none. */
export async function sharePicture(blob) {
  const file = new File([blob], "napoleons-game.png", { type: "image/png" });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); } catch (e) { if (e?.name !== "AbortError") throw e; }
    return;
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}
