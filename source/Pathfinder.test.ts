import { jest } from "@jest/globals"
import { Game } from "./Game"
import { Pathfinder } from "./Pathfinder"
import type { NodeData } from "./definitions/pathfinder"
import type { IPosition } from "./definitions/adventureland"
import type { GData } from "./definitions/adventureland-data"

beforeAll(async () => {
    await Game.getGData(true, false)
}, 60000)

test("Pathfinder.prepare", async () => {
    // Replace log with mock
    const log = console.log
    const debug = console.debug
    const logMock = jest.fn()
    const debugMock = jest.fn()
    console.log = logMock
    console.debug = debugMock

    await expect(async () => {
        await Pathfinder.prepare(Game.G, {
            showConsole: false,
        })
    }).not.toThrow()
    expect(Pathfinder.getGrid("main")).toBeDefined()
    expect(logMock).not.toHaveBeenCalled()
    expect(debugMock).not.toHaveBeenCalled()

    // Cheat
    await expect(async () => {
        await Pathfinder.prepare(Game.G, {
            cheat: true,
            showConsole: true,
        })
    }).not.toThrow()
    expect(logMock).not.toHaveBeenCalled()
    expect(debugMock).toHaveBeenCalled()
    expect(Pathfinder.canWalkPath({ map: "main", x: -95, y: 229 }, { map: "main", x: -137, y: 248 })).toBe(true)

    // Re-preparing without cheat removes previously added cheat paths
    await expect(Pathfinder.prepare(Game.G, { cheat: false, showConsole: false })).resolves.toBeUndefined()
    expect(Pathfinder.canWalkPath({ map: "main", x: -95, y: 229 }, { map: "main", x: -137, y: 248 })).toBe(false)

    // Invalid G throws without breaking previously prepared maps
    await expect(Pathfinder.prepare({} as GData)).rejects.toThrow()
    expect(Pathfinder.getGrid("main")).toBe(true)

    // Set log back to normal
    console.log = log
    console.debug = debug
})

test("Pathfinder.getPath", async () => {
    const mainSpawn: NodeData = { map: "main", x: Game.G.maps.main.spawns[0][0], y: Game.G.maps.main.spawns[0][1] }
    const mainOffset: NodeData = {
        map: "main",
        x: Game.G.maps.main.spawns[0][0] + 100,
        y: Game.G.maps.main.spawns[0][1] + 100,
    }
    const halloweenSpawn: NodeData = {
        map: "halloween",
        x: Game.G.maps.halloween.spawns[0][0],
        y: Game.G.maps.halloween.spawns[0][1],
    }

    // Simple line of sight path
    expect(() => {
        const path = Pathfinder.getPath(mainSpawn, mainOffset)
        expect(path).toHaveLength(2)
    }).not.toThrow()

    // Complicated cross-map path
    expect(() => {
        const path = Pathfinder.getPath(mainSpawn, halloweenSpawn)
        expect(path.length).toBeTruthy()
    }).not.toThrow()

    // Don't use town warps
    expect(() => {
        const path = Pathfinder.getPath(
            { map: "main", x: 383, y: 1480 },
            { map: "main", x: 17, y: -152 },
            { avoidTownWarps: true },
        )
        expect(path.length).toBeTruthy()
        for (const node of path) expect(node.method).not.toEqual("town")
    }).not.toThrow()

    // Avoids bank
    expect(() => {
        const path = Pathfinder.getPath({ map: "main", x: 0, y: 0 }, { map: "level2w", x: 0, y: 0 })
        expect(path.length).toBeTruthy()
        for (const node of path) {
            if (node) expect(node.map).not.toMatch(/^bank/)
        }
    }).not.toThrow()

    // Still goes to bank if the destination is in the bank
    expect(() => {
        const path = Pathfinder.getPath({ map: "main", x: 2, y: 3 }, { map: "bank_u", x: 4, y: 5 })
        expect(path.length).toBeTruthy()
        const end = path[path.length - 1]
        expect(end.map).toEqual("bank_u")
        expect(end.x).toEqual(4)
        expect(end.y).toEqual(5)
    }).not.toThrow()

    // Still exits bank if the start is in the bank
    expect(() => {
        const path = Pathfinder.getPath({ map: "bank_u", x: 2, y: 3 }, { map: "main", x: 4, y: 5 })
        expect(path.length).toBeTruthy()
        const end = path[path.length - 1]
        expect(end.map).toEqual("main")
        expect(end.x).toEqual(4)
        expect(end.y).toEqual(5)
    }).not.toThrow()

    // Omitting keys allows key-locked dungeon doors; empty keys blocks them
    const cryptSpawn: NodeData = {
        map: "crypt",
        x: Game.G.maps.crypt.spawns[0][0],
        y: Game.G.maps.crypt.spawns[0][1],
    }
    const cryptPath = Pathfinder.getPath(mainSpawn, cryptSpawn)
    expect(cryptPath[cryptPath.length - 1].method).toBe("enter")
    expect(() => Pathfinder.getPath(mainSpawn, cryptSpawn, { keys: [] })).toThrow()
    const keyedCryptPath = Pathfinder.getPath(mainSpawn, cryptSpawn, { keys: ["cryptkey"] })
    expect(keyedCryptPath[keyedCryptPath.length - 1].method).toBe("enter")

    // Different dungeon instances on the same map exit and re-enter
    const switchInstancePath = Pathfinder.getPath({ ...cryptSpawn, in: "crypt_a" }, { ...cryptSpawn, in: "crypt_b" })
    expect(switchInstancePath.some((node) => node.map === "cave" && node.method === "door")).toBe(true)
    expect(switchInstancePath[switchInstancePath.length - 1].method).toBe("enter")

    // Same dungeon instance stays inside the map
    const sameInstancePath = Pathfinder.getPath(
        { ...cryptSpawn, in: "crypt_a" },
        { map: "crypt", in: "crypt_a", x: cryptSpawn.x + 10, y: cryptSpawn.y },
    )
    expect(sameInstancePath.every((node) => node.map === "crypt" && node.method === "move")).toBe(true)

    // Invalid PathOptions throws
    expect(() =>
        Pathfinder.getPath(mainSpawn, mainOffset, {
            // @ts-expect-error -- verify WASM rejects invalid option types at runtime
            speed: "fast",
        }),
    ).toThrow()
})

test("Pathfinder.locateCraftNPC", () => {
    // craftsman location
    expect(Pathfinder.locateCraftNPC("pouchbow")).toStrictEqual<IPosition>({ map: "main", x: 92, y: 670 })
    // witch location
    expect(Pathfinder.locateCraftNPC("elixirpnres")).toStrictEqual<IPosition>({ map: "halloween", x: 858, y: -160 })
    // mcollector location
    expect(Pathfinder.locateCraftNPC("resistancering")).toStrictEqual<IPosition>({ map: "main", x: 81, y: -283 })
    // not craftable
    expect(() => {
        Pathfinder.locateCraftNPC("gem0")
    }).toThrow()
})

test("Pathfinder.locateExchangeNPC", () => {
    // general exchangeable
    expect(Pathfinder.locateExchangeNPC("gem0")).toStrictEqual<IPosition>({ map: "main", x: -25, y: -478 })
    // token
    expect(Pathfinder.locateExchangeNPC("monstertoken")).toStrictEqual<IPosition>({ map: "main", x: 126, y: -413 })
    // quest
    expect(Pathfinder.locateExchangeNPC("leather")).toStrictEqual<IPosition>({ map: "winterland", x: 262, y: -48.5 })
    // not exchangeable
    expect(() => {
        Pathfinder.locateExchangeNPC("mpot0")
    }).toThrow()
})

test("Pathfinder.locateMonster", () => {
    // harpy should have a lot of locations since it has a random spawn
    expect(Pathfinder.locateMonster("harpy").length).toBeGreaterThan(1)
})

test("Pathfinder.getSafeWalkTo", () => {
    const from: IPosition = { map: "main", x: 0, y: 0 }
    // Test precise floating point coordinates preserve precision when walkable
    const safeTarget: IPosition = { map: "main", x: 10.123456789, y: 15.987654321 }
    const result = Pathfinder.getSafeWalkTo(from, safeTarget)
    expect(result.x).toBe(safeTarget.x)
    expect(result.y).toBe(safeTarget.y)
})

test("Pathfinder.findClosestWalkable", () => {
    const walkableSpot: IPosition = { map: "main", x: 0, y: 0 }
    expect(Pathfinder.findClosestWalkable(walkableSpot)).toEqual(walkableSpot)

    const arenaEdge: IPosition = { map: "arena", x: -127.94, y: -218.74 }
    if (!Pathfinder.canStand(arenaEdge)) {
        const recovered = Pathfinder.findClosestWalkable(arenaEdge, 3)
        expect(recovered).toBeDefined()
        expect(Pathfinder.canStand(recovered!)).toBe(true)
    }

    const farAway: IPosition = { map: "main", x: 10000, y: 10000 }
    expect(Pathfinder.findClosestWalkable(farAway, 3)).toBeUndefined()
})
