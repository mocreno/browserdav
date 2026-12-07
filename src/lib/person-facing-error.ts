/**
 * Refused by the client itself for a reason the person can act on (a name
 * too long, no room, a damaged file); the message is shown as it is.
 */
export class PersonFacingError extends Error {}
