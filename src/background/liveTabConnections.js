import { detectBrowser, getDeviceId, getSyncConfig, NEW_TAB_HOSTS } from '../services/syncConfig';
import { SyncWebSocket } from '../services/syncWebSocket';

const connections = new Map();

export async function pushLiveTabs(clients = [...connections.values()]) {
    const config = getSyncConfig();
    if (!config.enableHostSync || !config.syncTabs || !clients.some(client => client.isConnected())) return;

    const [deviceId, openTabs] = await Promise.all([getDeviceId(), chrome.tabs.query({})]);
    const browser = detectBrowser();
    const tabs = openTabs
        .filter(tab => tab.url && !/^(chrome|edge):\/\//.test(tab.url))
        .map(({ id, url, title, active, windowId }) => ({ id, url, title, active, windowId, browser }));

    for (const client of clients) {
        if (client.isConnected()) client.pushTabs({ deviceId, tabs });
    }
}

export function refreshLiveTabConnections() {
    const { enableHostSync, syncTabs, hostApp = 'desktop' } = getSyncConfig();
    for (const [id, { port }] of Object.entries(NEW_TAB_HOSTS)) {
        const existing = connections.get(id);
        if (!enableHostSync || !syncTabs || id === hostApp) {
            existing?.disconnect();
            connections.delete(id);
        } else if (!existing) {
            const client = new SyncWebSocket({ url: `ws://127.0.0.1:${port}/ws/tabs`, tabsOnly: true });
            const push = () => pushLiveTabs([client]).catch(error => console.warn('[Live tabs]', error));
            client.on('connected', push);
            client.on('request-tabs', push);
            connections.set(id, client);
            void client.connect();
        }
    }
}
