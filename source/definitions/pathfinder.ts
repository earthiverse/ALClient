import type { PathNode, PathOptions, SafeWalkPoint } from "alpathfinder"
import type { ItemName, MapName } from "./adventureland-data.js"

export type { PathNode, PathOptions, SafeWalkPoint }

export type NodeData = {
    map: MapName
    /** Instance ID */
    in?: string | undefined
    x: number
    y: number
}

export type PathfinderOptions = {
    avoidTownWarps?: boolean | undefined
    avoidMaps?: MapName[] | undefined
    getWithin?: number | undefined
    /** Item keys available to unlock key-gated doors. Omit to allow all key doors; pass `[]` to block all key doors. */
    keys?: ItemName[] | undefined
    /** Active instance ID at the starting position (such as `character.in`). */
    fromInstance?: string | undefined
    /** Target instance ID at the destination when routing to a specific dungeon room. */
    toInstance?: string | undefined
    useBlink?: boolean | undefined
    costs?:
        | {
              blink?: number | undefined
          }
        | undefined
    speed?: number | undefined
    /** If set, we will console.log() messages */
    showConsole?: boolean | undefined
}
