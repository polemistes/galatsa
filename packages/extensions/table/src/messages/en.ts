// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// Text of the table extension (namespace "galatsa.table"). Keys ending in
// ".step" name the undo step a command makes, as in "Undo new table".

import type nb from "./nb.ts";

export default {
  name: "Table",
  tool: "Table",
  insert: "Insert table",
  "insert.step": "new table",
  "add-row": "Add row",
  "add-row.step": "new row",
  "add-col": "Add column",
  "add-col.step": "new column",
  "row-above": "Insert row above",
  "row-above.step": "new row",
  "row-below": "Insert row below",
  "row-below.step": "new row",
  "col-left": "Insert column to the left",
  "col-left.step": "new column",
  "col-right": "Insert column to the right",
  "col-right.step": "new column",
  "delete-row": "Delete row",
  "delete-row.step": "row deletion",
  "delete-col": "Delete column",
  "delete-col.step": "column deletion",
  "move-row": "Move row",
  "move-row.step": "row move",
  "move-col": "Move column",
  "move-col.step": "column move",
  "set-widths": "Change column widths",
  "set-widths.step": "column widths",
  distribute: "Distribute columns evenly",
  set: "Change table",
  "set.step": "table change",
  format: "Format cells",
  "format.step": "cell formatting",
  "header-row": "Header row",
  fill: "Background",
  "border-color": "Borders",
  "border-width": "Border width",
  open: "Edit table",
  "section.look": "Look",
} satisfies Record<keyof typeof nb, string>;
