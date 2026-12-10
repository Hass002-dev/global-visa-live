/*
 * Before a page talks to the database, Firebase asks Google's bot check for a pass.
 * If the bot check cannot load (ad blocker, office network, weak signal), Firebase
 * waits for it for ever: forms stay on "Sending" and the portal never opens.
 *
 * This gives the bot check a time limit. After that, Firebase carries on without
 * a pass instead of waiting. The first wait is long, to be fair to slow phones.
 * Once it has failed, later waits are short, so a visitor is not held up again
 * and again.
 */
export function withTimeLimit(provider, seconds = 8) {
    const askForPass = provider.getToken.bind(provider);
    let timedOutBefore = false;

    provider.getToken = () => new Promise((resolve, reject) => {
        const secondsToWait = timedOutBefore ? 1 : seconds;
        const timer = setTimeout(() => {
            timedOutBefore = true;
            reject(new Error('The bot check did not load in time'));
        }, secondsToWait * 1000);

        askForPass()
            .then(resolve, reject)
            .finally(() => clearTimeout(timer));
    });

    return provider;
}
