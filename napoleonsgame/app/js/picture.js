/**
 * A picture of your win, to send to friends: your general's head (or the
 * sword, if you haven't chosen one), your name and what you won with.
 */
import { HEADS } from "./heads.js?v=6e16a2a";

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
  await Promise.all(["700 46px 'Mila Script Sans'", "300 80px 'DM Sans'"].map((f) => document.fonts?.load?.(f))).catch(() => {});

  // A hairline frame, like the edge of a card.
  g.strokeStyle = INK;
  g.lineWidth = 2;
  g.globalAlpha = 0.28;
  g.strokeRect(54, 54, W - 108, H - 108);
  g.globalAlpha = 1;

  const logo = await load("assets/brand/logo.webp").catch(() => null);
  const mark = (w, y) => { if (logo) g.drawImage(logo, (W - w) / 2, y, w, w * logo.height / logo.width); };
  if (icon && HEADS[icon]) {
    mark(250, 1110);
    const { box: [x, y, size], d } = HEADS[icon];
    const across = 300, k = across / size;
    g.save();
    g.translate((W - across) / 2, 270);
    g.scale(k, k);
    g.translate(-x, -y);
    g.fill(new Path2D(d));
    g.restore();
  } else mark(500, 290);

  // Small and well apart. Canvas puts a letter's spacing after it, the last one's too, so
  // each line is moved over by half of that to sit in the middle.
  const text = (words, y, size, font, gap = 0, most = 800) => {
    g.letterSpacing = `${gap}px`;
    let px = size;
    do { g.font = font.replace("$", px); px -= 2; } while (g.measureText(words).width > most && px > 24);
    g.fillText(words, W / 2 + gap / 2, y);
  };
  text(name.toUpperCase(), 712, 46, "700 $px 'Mila Script Sans', sans-serif", 8);
  g.globalAlpha = 0.45;
  g.fillRect(W / 2 - 32, 756, 64, 2);
  g.globalAlpha = 0.75;
  text("won Napoleon’s Game with", 826, 32, "300 $px 'DM Sans', sans-serif", 1);
  g.globalAlpha = 1;
  text(score, 928, 80, "300 $px 'DM Sans', sans-serif", 2);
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
