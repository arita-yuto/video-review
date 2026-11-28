export async function storageTargetIsUp(name: string, healthURL: string): Promise<boolean> {
    let up = false;

    try {
        const res = await fetch(healthURL);
        up = res.ok;
    } catch {
        // An unreachable service counts as down.
    }

    // Integration tests skip a service that is down; CI sets this so that they fail instead.
    if (!up && process.env.STORAGE_TESTS_REQUIRED === "1") {
        throw new Error(`${name} is not reachable at ${healthURL} and STORAGE_TESTS_REQUIRED is set`);
    }

    return up;
}
