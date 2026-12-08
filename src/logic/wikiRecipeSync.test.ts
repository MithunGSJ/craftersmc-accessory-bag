import { describe, it, expect } from 'vitest';
import { extractTemplateBlocks, parseCraftTemplate } from '../../scripts/extractWikiRecipes.ts';
import { parseWikiAccessoriesHtml } from '../../scripts/syncWikiData.ts';
import { ACCESSORY_RECIPES } from '../data/accessoryRecipes.ts';
import { ALL_ACCESSORIES, findAccessoryById } from '../data/accessoryRegistry.ts';
import { getWikiSyncStatus } from '../server/wikiSyncWorker.ts';

describe('Wiki Recipe Extraction & Synchronization', () => {
  it('extracts balanced {{Craft}} templates with nested {{Slot}} templates', () => {
    const sampleWikitext = `
== Obtaining ==
{{Craft
|A1={{Slot|Sugar Cane|12}}|A2={{Slot|Sugar Cane|12}}|A3={{Slot|Sugar Cane|12}}
|B1={{Slot|Sugar Cane|12}}|B2={{Slot|Air}}|B3={{Slot|Sugar Cane|12}}
|C1={{Slot|Sugar Cane|12}}|C2={{Slot|Sugar Cane|12}}|C3={{Slot|Sugar Cane|12}}
|Result={{Slot|Speed Talisman}}
}}
Some other text {{AnotherTemplate|val=1}}
`;

    const blocks = extractTemplateBlocks(sampleWikitext, 'Craft');
    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toContain('Result={{Slot|Speed Talisman}}');
  });

  it('correctly parses recipe ingredients and target name from Craft template', () => {
    const craftBlock = `{{Craft
|A1={{Slot|Poisonous Potato|1}}|A2={{Slot|Poisonous Potato|1}}|A3={{Slot|Poisonous Potato|1}}
|B1={{Slot|Poisonous Potato|1}}|B2={{Slot|Poisonous Potato|1}}|B3={{Slot|Poisonous Potato|1}}
|C1={{Slot|Poisonous Potato|1}}|C2={{Slot|Poisonous Potato|1}}|C3={{Slot|Poisonous Potato|1}}
|Result={{Slot|Vaccine Talisman}}
}}`;

    const parsed = parseCraftTemplate(craftBlock);
    expect(parsed).not.toBeNull();
    expect(parsed?.targetId).toBe('VACCINE_TALISMAN');
    expect(parsed?.targetName).toBe('Vaccine Talisman');
    expect(parsed?.ingredients).toHaveLength(1);
    expect(parsed?.ingredients[0].itemId).toBe('poisonous_potato');
    expect(parsed?.ingredients[0].count).toBe(9);
  });

  it('correctly detects upgradesFrom accessory in Craft template', () => {
    const craftBlock = `{{Craft
|A1={{Slot|Air}}|A2={{Slot|Enchanted Sugar|32}}|A3={{Slot|Air}}
|B1={{Slot|Enchanted Sugar|32}}|B2={{Slot|Speed Talisman}}|B3={{Slot|Enchanted Sugar|32}}
|C1={{Slot|Air}}|C2={{Slot|Air}}|C3={{Slot|Air}}
|Result={{Slot|Speed Ring}}
}}`;

    const parsed = parseCraftTemplate(craftBlock);
    expect(parsed).not.toBeNull();
    expect(parsed?.targetId).toBe('SPEED_RING');
    expect(parsed?.upgradesFrom).toBe('SPEED_TALISMAN');
    expect(parsed?.ingredients).toHaveLength(1);
    expect(parsed?.ingredients[0].itemId).toBe('enchanted_sugar');
    expect(parsed?.ingredients[0].count).toBe(96);
  });

  it('merges scraped wiki recipes into ACCESSORY_RECIPES dynamically', () => {
    expect(ACCESSORY_RECIPES['SPEED_TALISMAN']).toBeDefined();
    expect(ACCESSORY_RECIPES['SPEED_RING']).toBeDefined();
    expect(ACCESSORY_RECIPES['DRACONIC_ARTIFACT']).toBeDefined();
    expect(ACCESSORY_RECIPES['BAMBOO_RING']).toBeDefined();
    expect(Object.keys(ACCESSORY_RECIPES).length).toBeGreaterThan(40);
  });

  it('incorporates dynamic wiki accessories into ALL_ACCESSORIES registry', () => {
    expect(ALL_ACCESSORIES.length).toBeGreaterThanOrEqual(77);
    const speed = findAccessoryById('SPEED_TALISMAN');
    expect(speed).toBeDefined();
    expect(speed?.baseRarity).toBe('COMMON');

    // Verify all accessories have valid properties
    for (const acc of ALL_ACCESSORIES) {
      expect(acc.id).toBeTruthy();
      expect(acc.name).toBeTruthy();
      expect(acc.baseRarity).toBeTruthy();
      expect(acc.category).toBeTruthy();
      expect(acc.tier).toBeGreaterThanOrEqual(1);
      expect(acc.loreLines).toBeInstanceOf(Array);
    }
  });

  it('reports active 30-minute wiki sync status', () => {
    const status = getWikiSyncStatus();
    expect(status.intervalMinutes).toBe(30);
    expect(status.nextSyncTime).toBeGreaterThan(Date.now() - 1000);
    expect(status.totalAccessories).toBeGreaterThanOrEqual(70);
    expect(status.totalRecipes).toBeGreaterThanOrEqual(30);
  });

  it('does not treat String or Enchanted String as accessory upgrade parent', () => {
    const craftBlock = `{{Craft
|A1={{Slot|Enchanted String|32}}|A2={{Slot|Enchanted String|32}}|A3={{Slot|Enchanted String|32}}
|B1={{Slot|Enchanted String|32}}|B2={{Slot|Air}}|B3={{Slot|Enchanted String|32}}
|C1={{Slot|Enchanted String|32}}|C2={{Slot|Enchanted String|32}}|C3={{Slot|Enchanted String|32}}
|Result={{Slot|Tarantula Talisman}}
}}`;
    const parsed = parseCraftTemplate(craftBlock);
    expect(parsed).not.toBeNull();
    expect(parsed?.upgradesFrom).toBeUndefined();
    expect(parsed?.ingredients.some(i => i.itemId === 'enchanted_string')).toBe(true);
  });

  it('parses redesigned CraftersMC Wiki nested-table Slot layout with rowspan and minetip descriptions', () => {
    const html = `
      <table class="table zebra sortable">
        <tbody>
          <tr>
            <th class="unsortable">Slot\n</th>
            <th>Accessory\n</th>
            <th>Rarity\n</th>
            <th class="unsortable">Obtaining\n</th>
          </tr>
          <tr>
            <td>
              <table><tbody><tr><td>
                <span class="invslot"><span class="invslot-item" data-minetip-text="&amp;7Magic Find: &amp;b+1%//&amp;7Grants &amp;6+1&#123;icon:Coin&#125; coin//&#123;icon:Rare&#125; &#123;icon:Accessory&#125;"><img alt="Seal.png" src="/images/thumb/Seal_of_the_Oceans.png/32px-Seal_of_the_Oceans.png" /></span></span>
              </td></tr></tbody></table>
            </td>
            <td><img alt="Seal of the Oceans.png" src="/images/thumb/Seal_of_the_Oceans.png/14px-Seal_of_the_Oceans.png" /> <a href="/wiki/Seal_of_the_Oceans" title="Seal of the Oceans"><span class="mcfont">Seal of the Oceans</span></a></td>
            <td><img alt="Icon Rare.png" src="/images/thumb/Icon_Rare.png/42px-Icon_Rare.png" /></td>
            <td rowspan="2">"<span class="mcfont">Lost Treasures</span>" quest</td>
          </tr>
          <tr>
            <td>
              <table><tbody><tr><td>
                <span class="invslot"><span class="invslot-item" data-minetip-text="&amp;7Speed: &amp;b+1//Source Collection: &amp;eSugar Cane 2/&#123;icon:Uncommon&#125;"><img alt="Seal.png" src="/images/thumb/Seal_of_the_Seas.png/32px-Seal_of_the_Seas.png" /></span></span>
              </td></tr></tbody></table>
            </td>
            <td><img alt="Seal of the Seas.png" src="/images/thumb/Seal_of_the_Seas.png/14px-Seal_of_the_Seas.png" /> <a href="/wiki/Seal_of_the_Seas" title="Seal of the Seas"><span class="mcfont">Seal of the Seas</span></a></td>
            <td><img alt="Icon Uncommon.png" src="/images/thumb/Icon_Uncommon.png/82px-Icon_Uncommon.png" /></td>
          </tr>
          <tr>
            <td></td>
            <td><img alt="Beta Fish.png" src="/images/thumb/Beta_Fish.png/14px-Beta_Fish.png" /> <a href="/wiki/Beta_Fish" title="Beta Fish"><span class="mcfont">Beta Fish</span></a></td>
            <td><img alt="Icon Special.png" src="/images/thumb/Icon_Special.png/66px-Icon_Special.png" /></td>
            <td>Removed</td>
          </tr>
        </tbody>
      </table>
    `;

    const parsed = parseWikiAccessoriesHtml(html);
    expect(parsed).toHaveLength(3);
    expect(parsed[0]).toMatchObject({
      id: 'SEAL_OF_THE_OCEANS',
      name: 'Seal of the Oceans',
      rarity: 'RARE',
      description: 'Magic Find: +1% Grants +1 coin',
      source: '"Lost Treasures" quest',
      imageFileName: 'Seal_of_the_Oceans.png',
      isObtainable: true,
      statusFlag: 'OBTAINABLE'
    });
    expect(parsed[1]).toMatchObject({
      id: 'SEAL_OF_THE_SEAS',
      name: 'Seal of the Seas',
      rarity: 'UNCOMMON',
      source: '"Lost Treasures" quest',
      isObtainable: true
    });
    expect(parsed[2]).toMatchObject({
      id: 'BETA_FISH',
      rarity: 'SPECIAL',
      description: '',
      source: 'Removed',
      isObtainable: false,
      statusFlag: 'REMOVED'
    });
  });

  it('retains Piggy Bank degraded variants in ALL_ACCESSORIES regardless of wiki table omissions', () => {
    const cracked = findAccessoryById('CRACKED_PIGGY_BANK');
    const broken = findAccessoryById('BROKEN_PIGGY_BANK');
    expect(cracked).toBeDefined();
    expect(cracked?.isDegradedVariant).toBe(true);
    expect(cracked?.familyId).toBe('piggy_bank');
    expect(broken).toBeDefined();
    expect(broken?.isDegradedVariant).toBe(true);
    expect(broken?.familyId).toBe('piggy_bank');
  });

  it('parses legacy 4-column Wiki table layout without Slot column', () => {
    const legacyHtml = `
      <table>
        <tr><th>Accessory</th><th>Rarity</th><th>Description</th><th>Obtaining</th></tr>
        <tr>
          <td><img alt="Speed Talisman.png" /><a title="Speed Talisman"><span class="mcfont">Speed Talisman</span></a></td>
          <td><img alt="Icon_Common.png" /></td>
          <td>Speed: +1</td>
          <td>Crafting ( Sugar Cane 2)</td>
        </tr>
      </table>
    `;
    const parsed = parseWikiAccessoriesHtml(legacyHtml);
    expect(parsed).toHaveLength(1);
    expect(parsed[0]).toMatchObject({
      id: 'SPEED_TALISMAN',
      name: 'Speed Talisman',
      rarity: 'COMMON',
      description: 'Speed: +1',
      source: 'Crafting ( Sugar Cane 2)',
      imageFileName: 'Speed_Talisman.png',
      isObtainable: true
    });
  });

  it('returns empty array when wiki HTML contains no parseable accessories', () => {
    expect(parseWikiAccessoriesHtml('<div>Temporary error</div>')).toEqual([]);
  });
});
