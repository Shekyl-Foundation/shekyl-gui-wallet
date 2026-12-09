/**
 * What "3-layer protection" is. Membership proof, spend authorization,
 * and amount privacy, in the words the Security panel uses.
 *
 * Kept out of the component file: a module that renders a component
 * does not also export this list.
 */
export const PROTECTION_LAYERS = [
  {
    name: "Membership proof",
    text: "The spend is hidden among every output on the chain.",
  },
  {
    name: "Spend authorization",
    text: "Two signatures have to be valid: one today's computers cannot forge, and one a quantum computer cannot forge.",
  },
  {
    name: "Amount privacy",
    text: "The amount is hidden.",
  },
] as const;
