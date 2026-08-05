/**
 * Crush Constants
 *
 * Centralized constants for Crush agent integration.
 */

import { trimIdent } from '@/utils/trimIdent';

/**
 * Instruction for changing chat title
 */
export const CHANGE_TITLE_INSTRUCTION = trimIdent(
  `Based on this message, call functions.happy__change_title to change chat session title that would represent the current task. If chat idea would change dramatically - call this function again to update the title.`
);
