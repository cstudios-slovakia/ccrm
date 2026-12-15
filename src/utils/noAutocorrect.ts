/**
 * Attributes for a field where a name or a search term is typed: a search box, a picker's filter.
 *
 * Spread onto the `<input>`: `<input value={query} {...NO_AUTOCORRECT} />`.
 *
 * A phone keyboard (and Safari on a Mac) rewrites a surname it does not know into a dictionary
 * word, the search then finds nothing, and the user only notices a few seconds later. These
 * attributes ask the keyboard to leave the text alone. They are a request: iOS and current Chrome
 * honour it, some Android keyboards do not.
 *
 * Not for notes, descriptions or messages, where people write sentences and want the help.
 */
export const NO_AUTOCORRECT = {
  autoCorrect: "off",
  autoCapitalize: "off",
  autoComplete: "off",
  spellCheck: false,
} as const;
