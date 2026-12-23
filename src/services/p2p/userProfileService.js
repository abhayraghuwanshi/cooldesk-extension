const PROFILE_KEY = 'userProfile';
const NAME_LIMIT = 30;

// Display names are editable labels. The browser ID is stable identity
// metadata for this install and is never used as a credential.
class UserProfileService {
    listeners = new Set();
    pending = Promise.resolve();

    withProfileLock(operation) {
        const run = () => navigator.locks
            ? navigator.locks.request('cooldesk-user-profile', operation)
            : operation();
        const result = this.pending.then(run);
        this.pending = result.catch(() => {});
        return result;
    }

    async readProfile() {
        const { userProfile } = await chrome.storage.local.get([PROFILE_KEY]);
        return userProfile && typeof userProfile === 'object' ? userProfile : {};
    }

    async writeProfile(profile) {
        await chrome.storage.local.set({ [PROFILE_KEY]: profile });
        const saved = await this.readProfile();
        if (saved.browserId !== profile.browserId || saved.username !== profile.username) {
            throw new Error('Could not save your local profile.');
        }
    }

    completeProfile(profile) {
        const browserId = profile.browserId || (
            'browser_' + Array.from(crypto.getRandomValues(new Uint8Array(16)),
                byte => byte.toString(16).padStart(2, '0')).join('')
        );
        return {
            ...profile,
            browserId,
            username: profile.username || this.generateDefaultUsername(),
            createdAt: profile.createdAt ?? Date.now(),
        };
    }

    getProfile() {
        return this.withProfileLock(async () => {
            const stored = await this.readProfile();
            const profile = this.completeProfile(stored);
            if (!stored.browserId || !stored.username || stored.createdAt == null) {
                await this.writeProfile(profile);
            }
            return profile;
        });
    }

    async getBrowserId() {
        return (await this.getProfile()).browserId;
    }

    async init() {
        return this.getUsername();
    }

    async getUsername() {
        return (await this.getProfile()).username;
    }

    generateDefaultUsername() {
        const adjectives = ['Swift', 'Bright', 'Cool', 'Smart', 'Quick', 'Bold', 'Wise', 'Keen', 'Sharp', 'Clever'];
        const nouns = ['Fox', 'Eagle', 'Tiger', 'Wolf', 'Hawk', 'Lion', 'Bear', 'Owl', 'Panda', 'Falcon'];
        const [adj, noun, number] = crypto.getRandomValues(new Uint16Array(3));
        return `${adjectives[adj % adjectives.length]}${nouns[noun % nouns.length]}${number % 100}`;
    }

    async setUsername(name) {
        const username = typeof name === 'string' ? name.trim().normalize('NFC') : '';
        if (!username) throw new Error('Enter a display name.');
        if ([...username].length > NAME_LIMIT) throw new Error('Use 30 characters or fewer.');
        if (/[\p{Cc}\u202A-\u202E\u2066-\u2069]/u.test(username)) {
            throw new Error('Remove line breaks and invisible formatting from the name.');
        }

        const profile = await this.withProfileLock(async () => {
            const stored = this.completeProfile(await this.readProfile());
            const updated = { ...stored, username, updatedAt: Date.now() };
            await this.writeProfile(updated);
            return updated;
        });

        this.listeners.forEach(listener => listener(profile.username));
        return profile.username;
    }

    subscribe(listener) {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }
}

export const userProfileService = new UserProfileService();
