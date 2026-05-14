// Formatage déterministe pour éviter les écarts serveur/client pendant l'hydratation.

const FRENCH_MONTHS = ["janv.", "fevr.", "mars", "avr.", "mai", "juin", "juil.", "aout", "sept.", "oct.", "nov.", "dec."];

function asDate(value: string | null) {
  if (!value) {
    return null;
  }

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return null;
  }

  return date;
}

export function formatDateLabel(value: string | null) {
  const date = asDate(value);
  if (!date) {
    return "Non precisee";
  }

  return `${date.getUTCDate()} ${FRENCH_MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
}

export function formatDateTimeLabel(value: string | null) {
  const date = asDate(value);
  if (!date) {
    return "Non precisee";
  }

  const hours = String(date.getUTCHours()).padStart(2, "0");
  const minutes = String(date.getUTCMinutes()).padStart(2, "0");
  return `${formatDateLabel(value)} ${hours}:${minutes} UTC`;
}
