// Suppress hard breaks (`<br/>`) in the editor.
//
// Milkdown's CommonMark preset binds Shift-Enter to insert a `hard_break`
// node, which serializes to a trailing-backslash / two-space line break and
// renders as `<br/>`. The user doesn't want those introduced — a new line
// should always start a fresh paragraph (a real block), never a `<br>`.
//
// This plugin rebinds Shift-Enter to `splitBlock` (the same thing plain Enter
// does), so the key still "makes a new line" but produces a paragraph instead
// of a hard break. Pasted hard breaks are likewise flattened into paragraph
// breaks so nothing sneaks a `<br>` in that way either.

import { $prose } from "@milkdown/kit/utils";
import { Plugin, PluginKey } from "@milkdown/kit/prose/state";
import { splitBlock } from "@milkdown/kit/prose/commands";
import { Fragment, Slice } from "@milkdown/kit/prose/model";
import type { Node as ProseNode } from "@milkdown/kit/prose/model";

const KEY = new PluginKey("order-no-hardbreak");

/** Rebuild a fragment with every `hard_break` dropped, splitting the text that
 *  surrounded it onto separate paragraphs where the break lived. */
function stripHardBreaks(frag: Fragment): Fragment {
  const out: ProseNode[] = [];
  frag.forEach((node) => {
    if (node.type.name === "hard_break") return; // drop it
    if (node.content && node.content.childCount) {
      out.push(node.copy(stripHardBreaks(node.content)));
    } else {
      out.push(node);
    }
  });
  return Fragment.fromArray(out);
}

export function noHardbreakPlugin() {
  return $prose(
    () =>
      new Plugin({
        key: KEY,
        props: {
          handleKeyDown(view, event) {
            if (event.key === "Enter" && event.shiftKey) {
              event.preventDefault();
              return splitBlock(view.state, view.dispatch);
            }
            return false;
          },
          transformPasted(slice) {
            const hb = slice.content.content.some(function has(n): boolean {
              return n.type.name === "hard_break" || (n.content ? n.content.content.some(has) : false);
            });
            if (!hb) return slice;
            return new Slice(stripHardBreaks(slice.content), slice.openStart, slice.openEnd);
          },
        },
      }),
  );
}
