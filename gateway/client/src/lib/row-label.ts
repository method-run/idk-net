/**
 * The ids that name a button or a link in a row of a list, such as "Remove" in the row for
 * Bao. The control is labelled by itself and then by the name in the row, so a screen reader
 * says "Remove Bao". Used by the lists of friends, services, and trusted devices, on the
 * dashboard and on the road screen.
 *
 * @complexity O(1)
 */
export function rowLabel(
  /** The kind of row, such as "friend". It keeps the ids of two lists apart. */
  kind: string,
  /** The id of the row's item. */
  id: string,
) {
  const nameId = `${kind}-name-${id}`;

  return {
    /** Put this id on the element that holds the row's name. */
    nameId,
    /** The props for one control in the row. `action` keeps the ids of two controls apart. */
    control(action: string) {
      const controlId = `${kind}-${action}-${id}`;
      return { id: controlId, 'aria-labelledby': `${controlId} ${nameId}` };
    },
  };
}
