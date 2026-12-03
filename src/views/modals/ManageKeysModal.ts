import { App, Modal, Notice } from "obsidian";
import HealthConnectPlugin from "../../main";

export class ManageKeysModal extends Modal {
    private plugin: HealthConnectPlugin;
    private onUpdate?: () => void;

    constructor(app: App, plugin: HealthConnectPlugin, onUpdate?: () => void) {
        super(app);
        this.plugin = plugin;
        this.onUpdate = onUpdate;
    }

    async onOpen() {
        const { contentEl } = this;
        contentEl.empty();
        contentEl.createEl('h3', { text: '⚙️ Manage Available Keys Pool' });
        contentEl.createEl('p', { 
            text: 'This is the pool of frontmatter keys available when adding dashboard metric cards. You can add custom keys or hide unwanted ones.',
            cls: 'setting-item-description' 
        });

        const listContainer = contentEl.createDiv();
        listContainer.setCssStyles({
            maxHeight: '200px',
            overflowY: 'auto',
            border: '1px solid var(--background-modifier-border)',
            borderRadius: '6px',
            padding: '10px',
            marginBottom: '15px'
        });

        const renderList = async () => {
            listContainer.empty();
            const allScannedKeys = await this.plugin.getRawScannedKeys();
            const blacklisted = this.plugin.settings.blacklistedKeys || [];
            
            const activeKeys = allScannedKeys.filter(k => !blacklisted.includes(k));
            
            activeKeys.forEach(key => {
                const row = listContainer.createDiv();
                row.setCssStyles({
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    padding: '6px 0',
                    borderBottom: '1px solid var(--background-modifier-border-focus)'
                });
                
                row.createSpan({ text: key });
                
                const removeBtn = row.createEl('button', { text: 'Hide' });
                removeBtn.setCssStyles({ color: 'var(--text-error)' });
                removeBtn.onclick = async () => {
                    if (!this.plugin.settings.blacklistedKeys) this.plugin.settings.blacklistedKeys = [];
                    if (!this.plugin.settings.blacklistedKeys.includes(key)) {
                        this.plugin.settings.blacklistedKeys.push(key);
                    }
                    this.plugin.settings.customAvailableKeys = (this.plugin.settings.customAvailableKeys || []).filter(k => k !== key);
                    
                    await this.plugin.saveSettings();
                    await renderList();
                    if (this.onUpdate) this.onUpdate();
                };
            });

            if (activeKeys.length === 0) {
                listContainer.createSpan({ text: 'No active keys in pool.', style: 'color: var(--text-muted)' });
            }
        };

        await renderList();

        const blacklisted = this.plugin.settings.blacklistedKeys || [];
        if (blacklisted.length > 0) {
            contentEl.createEl('h4', { text: 'Hidden Keys' });
            
            const restoreContainer = contentEl.createDiv();
            restoreContainer.setCssStyles({
                maxHeight: '120px',
                overflowY: 'auto',
                border: '1px solid var(--background-modifier-border)',
                borderRadius: '6px',
                padding: '10px',
                marginBottom: '15px'
            });

            blacklisted.forEach(key => {
                const row = restoreContainer.createDiv();
                row.setCssStyles({
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    padding: '4px 0'
                });
                
                row.createSpan({ text: key });
                
                const restoreBtn = row.createEl('button', { text: 'Restore' });
                restoreBtn.onclick = async () => {
                    this.plugin.settings.blacklistedKeys = (this.plugin.settings.blacklistedKeys || []).filter(k => k !== key);
                    await this.plugin.saveSettings();
                    await renderList();
                    if (this.onUpdate) this.onUpdate();
                };
            });
        }

        const addContainer = contentEl.createDiv();
        addContainer.setCssStyles({
            display: 'flex',
            gap: '8px',
            alignItems: 'center',
            marginTop: '15px'
        });

        const keyInput = addContainer.createEl('input', { type: 'text', placeholder: 'New key name (e.g. caffeine)' });
        keyInput.setCssStyles({ flex: '1' });
        
        const addBtn = addContainer.createEl('button', { text: 'Add Custom Key', cls: 'mod-cta' });
        addBtn.onclick = async () => {
            const val = keyInput.value.trim();
            if (!val) {
                new Notice("Please enter a key name!");
                return;
            }
            if (!this.plugin.settings.customAvailableKeys) this.plugin.settings.customAvailableKeys = [];
            if (!this.plugin.settings.customAvailableKeys.includes(val)) {
                this.plugin.settings.customAvailableKeys.push(val);
            }
            if (this.plugin.settings.blacklistedKeys) {
                this.plugin.settings.blacklistedKeys = this.plugin.settings.blacklistedKeys.filter(k => k !== val);
            }
            await this.plugin.saveSettings();
            keyInput.value = '';
            new Notice(`Added "${val}" to available keys pool!`);
            await renderList();
            if (this.onUpdate) this.onUpdate();
        };
    }

    onClose() {
        this.contentEl.empty();
    }
}
