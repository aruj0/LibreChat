import { Constants } from 'librechat-data-provider';
import {
  getAralabMcpEndpointRules,
  isAralabMcpServerAllowed,
  stripAralabGatedMcpTools,
  filterAralabAllowedMcpServers,
  ARALAB_MCP_UNAVAILABLE_NOTE,
} from './mcpEndpoints';

const { mcp_delimiter, mcp_all } = Constants;
const ENV = { ARALAB_MCP_ENDPOINTS: 'm365=Aralab GPT|Large File Agents; x=Claude' };

describe('Aralab patch 17: MCP servers only on listed endpoints', () => {
  describe('getAralabMcpEndpointRules', () => {
    it('parses servers and their endpoints, trimming whitespace', () => {
      const rules = getAralabMcpEndpointRules({
        ARALAB_MCP_ENDPOINTS: ' m365 = Aralab GPT | Large File Agents ;  x=Claude ',
      });
      expect([...rules.keys()]).toEqual(['m365', 'x']);
      expect([...rules.get('m365')!]).toEqual(['Aralab GPT', 'Large File Agents']);
      expect([...rules.get('x')!]).toEqual(['Claude']);
    });

    it('is off (empty map) when the variable is unset, empty or blank', () => {
      expect(getAralabMcpEndpointRules({}).size).toBe(0);
      expect(getAralabMcpEndpointRules({ ARALAB_MCP_ENDPOINTS: '' }).size).toBe(0);
      expect(getAralabMcpEndpointRules({ ARALAB_MCP_ENDPOINTS: ' ; ; ' }).size).toBe(0);
    });

    it('fails closed on a malformed clause: the server is gated with no endpoint', () => {
      const rules = getAralabMcpEndpointRules({
        ARALAB_MCP_ENDPOINTS: 'm365=;phc-api; =Claude; x= | ;ok=Aralab GPT',
      });
      expect(rules.get('m365')?.size).toBe(0);
      expect(rules.get('phc-api')?.size).toBe(0);
      expect(rules.get('x')?.size).toBe(0);
      expect([...rules.get('ok')!]).toEqual(['Aralab GPT']);
      const env = { ARALAB_MCP_ENDPOINTS: 'm365=' };
      expect(isAralabMcpServerAllowed('m365', 'Aralab GPT', env)).toBe(false);
      expect(isAralabMcpServerAllowed('m365', 'Claude', env)).toBe(false);
      expect(isAralabMcpServerAllowed('other', 'Claude', env)).toBe(true);
    });

    it('fails closed when a clause has no server name: nothing is reachable anywhere', () => {
      /* `=Claude` names no server, so there is no way to tell what the operator meant
       * to gate; every MCP server is then denied rather than silently ungated. */
      const env = { ARALAB_MCP_ENDPOINTS: '=Aralab GPT' };
      expect(isAralabMcpServerAllowed('m365', 'Aralab GPT', env)).toBe(false);
      expect(isAralabMcpServerAllowed('phc-api', 'Aralab GPT', env)).toBe(false);
    });
  });

  describe('isAralabMcpServerAllowed', () => {
    it('allows a gated server only on its listed endpoints', () => {
      expect(isAralabMcpServerAllowed('m365', 'Claude', ENV)).toBe(false);
      expect(isAralabMcpServerAllowed('m365', 'Aralab GPT', ENV)).toBe(true);
      expect(isAralabMcpServerAllowed('m365', 'Large File Agents', ENV)).toBe(true);
      expect(isAralabMcpServerAllowed('m365', 'Aralab Alternative Thinker', ENV)).toBe(false);
    });

    it('leaves servers that are not listed ungated', () => {
      expect(isAralabMcpServerAllowed('phc-api', 'Claude', ENV)).toBe(true);
      expect(isAralabMcpServerAllowed('phc-api', null, ENV)).toBe(true);
    });

    it('fails closed for a null, undefined or empty provider', () => {
      expect(isAralabMcpServerAllowed('m365', null, ENV)).toBe(false);
      expect(isAralabMcpServerAllowed('m365', undefined, ENV)).toBe(false);
      expect(isAralabMcpServerAllowed('m365', '', ENV)).toBe(false);
      expect(isAralabMcpServerAllowed('m365', '   ', ENV)).toBe(false);
    });

    it('matches the endpoint exactly after trimming (no case folding)', () => {
      expect(isAralabMcpServerAllowed('m365', ' Aralab GPT ', ENV)).toBe(true);
      expect(isAralabMcpServerAllowed('m365', 'aralab gpt', ENV)).toBe(false);
      expect(isAralabMcpServerAllowed('m365', 'Aralab', ENV)).toBe(false);
    });

    it('allows everything when the variable is unset', () => {
      expect(isAralabMcpServerAllowed('m365', 'Claude', {})).toBe(true);
      expect(isAralabMcpServerAllowed('m365', null, {})).toBe(true);
    });

    it('gates the normalized form of a listed server name too', () => {
      const env = { ARALAB_MCP_ENDPOINTS: 'M365 Mail=Aralab GPT' };
      expect(isAralabMcpServerAllowed('M365_Mail', 'Claude', env)).toBe(false);
      expect(isAralabMcpServerAllowed('M365 Mail', 'Claude', env)).toBe(false);
      expect(isAralabMcpServerAllowed('M365_Mail', 'Aralab GPT', env)).toBe(true);
    });
  });

  describe('stripAralabGatedMcpTools', () => {
    const tools = [
      `list-mail-messages${mcp_delimiter}m365`,
      `${mcp_all}${mcp_delimiter}m365`,
      `x${mcp_delimiter}phc-api`,
      'web_search',
    ];

    it('removes the gated server tools, the mcp_all key included, on a non-listed endpoint', () => {
      expect(`${mcp_all}${mcp_delimiter}m365`).toBe('sys__all__sys_mcp_m365');
      const result = stripAralabGatedMcpTools(tools, 'Claude', ENV);
      expect(result.tools).toEqual([`x${mcp_delimiter}phc-api`, 'web_search']);
      expect(result.removed).toEqual([
        `list-mail-messages${mcp_delimiter}m365`,
        `${mcp_all}${mcp_delimiter}m365`,
      ]);
    });

    it('keeps everything on a listed endpoint', () => {
      const result = stripAralabGatedMcpTools(tools, 'Aralab GPT', ENV);
      expect(result.tools).toEqual(tools);
      expect(result.removed).toEqual([]);
    });

    it('keeps everything when the variable is unset', () => {
      const result = stripAralabGatedMcpTools(tools, 'Claude', {});
      expect(result.tools).toEqual(tools);
      expect(result.removed).toEqual([]);
    });

    it('takes the server from the text after the LAST delimiter', () => {
      const tricky = `send${mcp_delimiter}m365${mcp_delimiter}phc-api`;
      expect(stripAralabGatedMcpTools([tricky], 'Claude', ENV).tools).toEqual([tricky]);
      const gated = `send${mcp_delimiter}phc-api${mcp_delimiter}m365`;
      expect(stripAralabGatedMcpTools([gated], 'Claude', ENV).tools).toEqual([]);
    });

    it('handles undefined tools', () => {
      expect(stripAralabGatedMcpTools(undefined, 'Claude', ENV)).toEqual({
        tools: [],
        removed: [],
      });
    });
  });

  describe('filterAralabAllowedMcpServers', () => {
    it('drops gated servers not allowed on the endpoint, in order', () => {
      expect(filterAralabAllowedMcpServers(['m365', 'phc-api'], 'Claude', ENV)).toEqual({
        servers: ['phc-api'],
        removed: ['m365'],
      });
      expect(filterAralabAllowedMcpServers(['m365', 'phc-api'], 'Aralab GPT', ENV)).toEqual({
        servers: ['m365', 'phc-api'],
        removed: [],
      });
    });
  });

  it('exports the user-facing note verbatim', () => {
    expect(ARALAB_MCP_UNAVAILABLE_NOTE).toBe(
      'Some tools (Microsoft 365) are not available with this model. If the user asks for them, tell them to switch to one of the Aralab models.',
    );
  });
});
