/** What's noted about a packet, next to its eight TCP flags. */
export const NOTE = {
	/** From the second side to the one that sent the first packet. */
	reply: 0x100,
	/** The recording kept only its start. */
	cut: 0x200,
	/** It contradicts itself, or ends before its headers do. */
	broken: 0x400,
	/** TCP sent this before. */
	again: 0x800,
	/** One of several pieces of a packet. */
	piece: 0x1000,
	/** Something before it is missing in the recording. */
	missing: 0x2000,
	/** A message starts here. */
	starts: 0x4000,
	/** It came after later ones. */
	late: 0x8000
} as const;
