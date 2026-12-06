// The error every AI call ends with when no model answered. Kept in its own file so that ./screen.ts can extend it without a cycle.
export class AiUnavailable extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AiUnavailable";
  }
}
