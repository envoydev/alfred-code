// tools-order-types.mts - what the resolver of the tool order is given.
import type { Adapters, Inventory, Reach } from './tools-types.mts';

export interface OrderInput
{
    adapters: Adapters;
    inventory: Inventory | null;
    reach: Reach;
    // an agent is narrowed by the deny list; the main session is not
    agent: boolean;
}
