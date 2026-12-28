// spec-check-types.mts - the shape spec-check-classify.mts reads off a request and prints.

// What classify reads off a request, and what `report` prints from it.
export interface Classification
{
    surface: string;
    behaviour: string;
    verified: string;
    stacks: string[];
    security: string;
    bug: string;
    full: boolean;
    missing: string[];
    path: 'gated' | 'merged';
    reason: string;
    paths: string[];
    sizeFloor: 'trivial' | 'small' | 'standard';
    sizeReason: string;
}
