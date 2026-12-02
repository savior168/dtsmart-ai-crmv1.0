const RATE_SCALE = BigInt("10000000000");
const RATE_PATTERN = /^(?:0|[1-9]\d{0,9})(?:\.(\d{1,10}))?$/;

/** Convert one recorded receipt at a per-unit rate; round only the receipt total. */
export function convertPiReceipt(amount: number, rateInput: unknown): number | null {
  if (typeof rateInput !== "string" || !RATE_PATTERN.test(rateInput) || !Number.isFinite(amount)
    || amount <= 0 || Math.abs(amount * 100 - Math.round(amount * 100)) > 0.000001) return null;
  const match = RATE_PATTERN.exec(rateInput)!;
  const [integer] = rateInput.split(".");
  const scaledRate = BigInt(integer) * RATE_SCALE + BigInt((match[1] || "").padEnd(10, "0"));
  if (scaledRate <= BigInt(0)) return null;
  const amountCents = BigInt(Math.round(amount * 100));
  if (amountCents > BigInt(Number.MAX_SAFE_INTEGER)) return null;
  const resultCents = (amountCents * scaledRate + RATE_SCALE / BigInt(2)) / RATE_SCALE;
  if (resultCents <= BigInt(0) || resultCents > BigInt(Number.MAX_SAFE_INTEGER)) return null;
  return Number(resultCents) / 100;
}

export const convertPiReceiptToCny = convertPiReceipt;
