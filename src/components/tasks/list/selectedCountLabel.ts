/**
 * The "N selected" text of the bulk bar. Slovak declines it: 1 vybraná, 2 to 4 vybrané, 5 and more
 * vybraných. Hungarian and English do not change with the count.
 */
export const selectedCountLabel = (count: number, language: string): string =>
  language === "sk"
    ? count === 1
      ? "1 vybraná"
      : count >= 2 && count <= 4
        ? `${count} vybrané`
        : `${count} vybraných`
    : language === "hu"
      ? `${count} kiválasztva`
      : `${count} selected`;
