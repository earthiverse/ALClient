import { Constants } from "./Constants.js"
import type { ServerToClientEvents } from "./definitions/adventureland-server.js"

export type SocketEventMap = Record<string, (...args: never[]) => void>

export type SocketLike<Events extends SocketEventMap = ServerToClientEvents> = {
    disconnected?: boolean
    on<K extends keyof Events & string>(event: K, listener: Events[K]): unknown
    off<K extends keyof Events & string>(event: K, listener: Events[K]): unknown
}

export type SocketEventSettle<T> = {
    resolve: (value: T | PromiseLike<T>) => void
    reject: (reason?: unknown) => void
}

export type SocketEventHandlers<T, Events extends SocketEventMap = ServerToClientEvents> = {
    [K in keyof Events]?: (...args: [...Parameters<Events[K]>, SocketEventSettle<T>]) => void
}

export type SocketRequestOptions<T, Events extends SocketEventMap = ServerToClientEvents> = {
    /** Action name included in timeout and disconnect errors (for example "buyFromPonty"). */
    label: string
    events: SocketEventHandlers<T, Events>
    /** Defaults to Constants.TIMEOUT. */
    timeoutMs?: number
    /** Runs synchronously after listeners and timeout are attached. */
    emit?: () => void
    /** Allow starting while the socket is disconnected (used during initial connection). */
    canRunWhileDisconnected?: boolean
    /** Optional tracker that rejects this request when the socket disconnects. */
    tracker?: PendingRequestTracker
}

export class SocketTimeoutError extends Error {
    public readonly label: string
    public readonly timeoutMs: number

    constructor(label: string, timeoutMs: number) {
        super(`${label} timed out (${timeoutMs}ms)`)
        this.name = "SocketTimeoutError"
        this.label = label
        this.timeoutMs = timeoutMs
    }
}

export class SocketDisconnectedError extends Error {
    public readonly label: string
    public readonly reason?: string

    constructor(label: string, reason?: string) {
        super(reason ? `${label} failed (disconnected: ${reason})` : `${label} failed (disconnected)`)
        this.name = "SocketDisconnectedError"
        this.label = label
        this.reason = reason
    }
}

export class PendingRequestTracker {
    private readonly activeRejectors = new Set<(reason?: string) => void>()

    public track(onDisconnect: (reason?: string) => void): () => void {
        this.activeRejectors.add(onDisconnect)
        return () => {
            this.activeRejectors.delete(onDisconnect)
        }
    }

    public rejectAll(reason?: string): void {
        // Copy first so cleanup callbacks can safely remove themselves while iterating
        const rejectors = [...this.activeRejectors]
        this.activeRejectors.clear()
        for (const rejectRequest of rejectors) {
            rejectRequest(reason)
        }
    }

    public get size(): number {
        return this.activeRejectors.size
    }
}

/**
 * Waits for one of the given socket events to settle the promise, always clearing
 * the timeout and removing all registered listeners on resolve, reject, timeout, or disconnect.
 */
export function waitForSocketEvents<T, Events extends SocketEventMap = ServerToClientEvents>(
    socket: SocketLike<Events> | undefined,
    options: SocketRequestOptions<T, Events>,
): Promise<T> {
    if (!socket || (!options.canRunWhileDisconnected && socket.disconnected)) {
        return Promise.reject(new SocketDisconnectedError(options.label))
    }

    const timeoutMs = options.timeoutMs ?? Constants.TIMEOUT

    return new Promise<T>((resolve, reject) => {
        let isSettled = false
        let timer: ReturnType<typeof setTimeout> | undefined
        let untrack: (() => void) | undefined
        const registeredListeners: Array<{
            event: keyof Events & string
            listener: (...args: unknown[]) => void
        }> = []

        const cleanup = () => {
            if (timer !== undefined) {
                clearTimeout(timer)
                timer = undefined
            }

            if (untrack) {
                untrack()
                untrack = undefined
            }

            for (const { event, listener } of registeredListeners) {
                socket.off(event, listener as Events[typeof event])
            }
            registeredListeners.length = 0
        }

        const settleResolve = (value: T | PromiseLike<T>) => {
            if (isSettled) return
            isSettled = true
            cleanup()
            resolve(value)
        }

        const settleReject = (reason?: unknown) => {
            if (isSettled) return
            isSettled = true
            cleanup()
            reject(reason)
        }

        const settle: SocketEventSettle<T> = {
            resolve: settleResolve,
            reject: settleReject,
        }

        // Attach event listeners before emitting so synchronous responses are captured
        for (const eventName of Object.keys(options.events) as Array<keyof Events & string>) {
            const handler = options.events[eventName]
            if (!handler) continue

            const wrappedListener = (...args: unknown[]) => {
                try {
                    ;(handler as (...handlerArgs: unknown[]) => void)(...args, settle)
                } catch (error) {
                    settleReject(error)
                }
            }

            registeredListeners.push({ event: eventName, listener: wrappedListener })
            socket.on(eventName, wrappedListener as Events[typeof eventName])
        }

        if (options.tracker) {
            untrack = options.tracker.track((reason) => {
                settleReject(new SocketDisconnectedError(options.label, reason))
            })
        }

        timer = setTimeout(() => {
            settleReject(new SocketTimeoutError(options.label, timeoutMs))
        }, timeoutMs)

        // Emit after listeners, disconnect tracking, and timeout are armed
        if (options.emit) {
            try {
                options.emit()
            } catch (error) {
                settleReject(error)
            }
        }
    })
}
