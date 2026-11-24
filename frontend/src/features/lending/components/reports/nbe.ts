/** The National Bank's asset classes, in order (keys of every classification row). */
export const NBE_CLASSES = ['PASS', 'SPECIAL_MENTION', 'SUBSTANDARD', 'DOUBTFUL', 'LOSS'] as const;
export type NbeClass = (typeof NBE_CLASSES)[number];
/** The classes the National Bank counts as non-performing. */
export const NON_PERFORMING: readonly NbeClass[] = ['SUBSTANDARD', 'DOUBTFUL', 'LOSS'];
