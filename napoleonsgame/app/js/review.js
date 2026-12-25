/**
 * Writing a review of the game: a page of its own over whatever is behind
 * it, a box to write in, Send, and Back. Used from the profile and when
 * Napoleon asks. The reviews are kept for Dani (dani_reviews), never shown
 * in the game.
 */

import { sendReview } from "./account.js?v=a8bbc89";
import * as sound from "./sound.js?v=a8bbc89";

export function openReview() {
  const doc = globalThis.document;
  if (!doc?.body) return Promise.resolve(false);
  return new Promise((resolve) => {
    const box = doc.createElement("div");
    box.className = "overlay review-overlay";
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-labelledby", "review-title");
    box.innerHTML = `
      <div class="overlay-body review-body">
        <h2 class="smallcaps review-title" id="review-title">Your review</h2>
        <p class="review-hint">How has the game been for you so far? A few words help it keep growing.</p>
        <textarea class="field review-text" maxlength="4000" rows="7" aria-label="Your review"></textarea>
        <button class="btn review-send" type="button">Send</button>
        <p class="msg review-msg" aria-live="polite"></p>
      </div>
      <div class="overlay-foot btn-row">
        <button class="link-back review-back" type="button">Back</button>
      </div>`;
    doc.body.append(box);
    const text = box.querySelector(".review-text");
    const send = box.querySelector(".review-send");
    const msg = box.querySelector(".review-msg");
    const close = (sent) => { box.remove(); resolve(sent); };
    box.querySelector(".review-back").addEventListener("click", () => { sound.click(); close(false); });
    send.addEventListener("click", async () => {
      send.disabled = true;
      msg.textContent = "";
      try {
        await sendReview(text.value);
        sound.page();
        box.querySelector(".review-body").innerHTML =
          `<h2 class="smallcaps review-title">Thank you</h2><p class="review-hint">Your review has been sent. It means a great deal.</p>`;
        setTimeout(() => close(true), 2200);
      } catch (e) {
        msg.textContent = e.message;
        send.disabled = false;
      }
    });
    setTimeout(() => text.focus(), 50);
  });
}
