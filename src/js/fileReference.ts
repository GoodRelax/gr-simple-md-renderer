// Spec: INV-55, 5.16.7.
/** Spec: INV-55, INV-150. */
export type FileReference = { readonly kind: "file"; readonly isLaunched?: true; readonly hasUnconfirmedWrite?: boolean };
