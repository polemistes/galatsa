// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Attached to a number box (`{@attach inPageLanguage}`): its number is written as the
 * page's language writes numbers, "0,5" in Norwegian. Firefox does that when the value
 * is set, by the language of what the box is in then; a box that is given its first
 * value before it is in the page keeps "0.5" until the value changes.
 */
export function inPageLanguage(input: HTMLInputElement): void {
  const { value } = input;
  input.value = value;
}
