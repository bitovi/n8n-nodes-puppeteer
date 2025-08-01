import { IExecuteFunctions } from 'n8n-workflow';
import { Puppeteer } from '../Puppeteer/Puppeteer.node';
import puppeteer from 'puppeteer-extra';
import { NodeVM } from '@n8n/vm2';

jest.mock('puppeteer-extra');

// Mock @n8n/vm2
jest.mock('@n8n/vm2', () => ({
	makeResolverFromLegacyOptions: jest.fn().mockReturnValue({}),
	NodeVM: jest.fn().mockImplementation(() => ({
		on: jest.fn(),
		run: jest.fn().mockResolvedValue([{ json: { result: 'test success' } }]),
	})),
}));

describe('Puppeteer Node', () => {
	let nodeInstance: Puppeteer;
	let mockStaticData: { global: Record<string, any> };
	let mockPage: any;
	let mockBrowser: any;

	beforeEach(() => {
		// Reset mocks and create fresh instances for each test
		jest.clearAllMocks();

		nodeInstance = new Puppeteer();
		mockStaticData = { global: {} };

		// Create mock page and browser objects
		mockPage = {
			goto: jest.fn().mockResolvedValue({ status: () => 200, headers: () => ({}) }),
			content: jest.fn().mockResolvedValue('<html><body>Test Content</body></html>'),
			screenshot: jest.fn().mockResolvedValue(Buffer.from('fake-screenshot-data')),
			pdf: jest.fn().mockResolvedValue(Buffer.from('fake-pdf-data')),
			close: jest.fn().mockResolvedValue(undefined),
			isClosed: jest.fn().mockReturnValue(false),
			setViewport: jest.fn(),
			setExtraHTTPHeaders: jest.fn(),
			setCacheEnabled: jest.fn(),
			emulate: jest.fn(),
			setUserAgent: jest.fn(),
			url: jest.fn().mockReturnValue('https://persistent.example.com/'),
			target: jest.fn().mockReturnValue({ _targetId: 'test-page-id' }),
		};

		mockBrowser = {
			newPage: jest.fn().mockResolvedValue(mockPage),
			close: jest.fn().mockResolvedValue(undefined),
			disconnect: jest.fn().mockResolvedValue(undefined),
			isConnected: jest.fn().mockReturnValue(true),
			pages: jest.fn().mockResolvedValue([mockPage]),
		};

		// Configure the top-level puppeteer-extra mock functions
		(puppeteer.launch as jest.Mock).mockResolvedValue(mockBrowser);
		(puppeteer.connect as jest.Mock).mockResolvedValue(mockBrowser);
	});

	const createMockExecuteFunctions = (
		params: Record<string, any>,
		continueOnFailFlag = false,
	): IExecuteFunctions => {
		return {
			getInputData: () => [{ json: {} }],
			getNodeParameter: jest.fn((parameterName: string, itemIndex: number, fallback?: any) => {
				return params[parameterName] ?? fallback;
			}),
			helpers: {
				httpRequest: jest.fn(),
				returnJsonArray: (items: any[]) => items.map(item => ({ json: item })),
				prepareBinaryData: jest.fn().mockImplementation((data, fileName, mimeType) => ({
					data: data.toString('base64'),
					fileName,
					mimeType,
				})),
				normalizeItems: (items: any) => (Array.isArray(items) ? items : [items]),
				httpRequestWithAuthentication: jest.fn(),
				requestWithAuthenticationPaginated: jest.fn(),
			},
			continueOnFail: () => continueOnFailFlag,
			getNode: () => ({
				id: 'test',
				name: 'test',
				type: 'puppeteer',
				typeVersion: 1,
				position: [0, 0],
				parameters: {},
			}),
			getWorkflowStaticData: (type: string) => {
				if (type === 'global') {
					return mockStaticData.global;
				}
				return {};
			},
			prepareOutputData: jest.fn().mockImplementation(data => Promise.resolve([data])),
			getWorkflowDataProxy: jest.fn().mockReturnValue({ $json: {} }),
			getMode: () => 'manual',
		} as unknown as IExecuteFunctions;
	};

	describe('Test Core Functions', () => {
		it('should handle getPageContent operation', async () => {
			const mockExecuteFunctions = createMockExecuteFunctions({
				operation: 'getPageContent',
				url: 'https://example.com',
				options: { protocolTimeout: 30000 },
			});
			const result = await nodeInstance.execute.call(mockExecuteFunctions);

			expect(puppeteer.launch).toHaveBeenCalled();
			expect(puppeteer.connect).not.toHaveBeenCalled();
			expect(mockBrowser.newPage).toHaveBeenCalled();
			expect(mockPage.goto).toHaveBeenCalledWith('https://example.com/', expect.any(Object));
			expect(mockPage.content).toHaveBeenCalled();
			expect(result[0][0].json).toHaveProperty('body', '<html><body>Test Content</body></html>');
			expect(mockBrowser.close).toHaveBeenCalled();
			expect(mockBrowser.disconnect).not.toHaveBeenCalled();
		});

		it('should handle getScreenshot operation', async () => {
			const mockExecuteFunctions = createMockExecuteFunctions({
				operation: 'getScreenshot',
				url: 'https://example.com',
				options: { protocolTimeout: 30000 },
				dataPropertyName: 'screenshot',
				imageType: 'png',
				fullPage: true,
			});
			const result = await nodeInstance.execute.call(mockExecuteFunctions);

			expect(mockPage.screenshot).toHaveBeenCalledWith({ type: 'png', fullPage: true });
			expect(result[0][0]).toHaveProperty('binary');
			expect(result[0][0].binary?.screenshot).toBeDefined();
			expect(mockBrowser.close).toHaveBeenCalled();
		});

		it('should handle getPDF operation', async () => {
			const mockExecuteFunctions = createMockExecuteFunctions({
				operation: 'getPDF',
				url: 'https://example.com',
				options: { protocolTimeout: 30000 },
				dataPropertyName: 'pdf',
				scale: 1,
				preferCSSPageSize: false,
				format: 'A4',
				margin: {},
			});
			const result = await nodeInstance.execute.call(mockExecuteFunctions);

			expect(mockPage.pdf).toHaveBeenCalled();
			expect(result[0][0]).toHaveProperty('binary');
			expect(result[0][0].binary?.pdf).toBeDefined();
			expect(mockBrowser.close).toHaveBeenCalled();
		});

		it('should handle runCustomScript operation', async () => {
			const mockExecuteFunctions = createMockExecuteFunctions({
				operation: 'runCustomScript',
				scriptCode: 'return [{ json: { result: "test success" } }];',
				options: { protocolTimeout: 30000 },
			});
			const result = await nodeInstance.execute.call(mockExecuteFunctions);

			expect(NodeVM).toHaveBeenCalled();
			const vmInstance = (NodeVM as unknown as jest.Mock).mock.results[0].value;
			expect(vmInstance.run).toHaveBeenCalled();
			expect(result[0][0].json).toHaveProperty('result', 'test success');
			expect(mockBrowser.close).toHaveBeenCalled();
		});
	});

	describe('Persistent Session and Error Handling', () => {
		it('should connect to a persistent session using browserWSEndpoint', async () => {
			const mockExecuteFunctions = createMockExecuteFunctions({
				operation: 'getPageContent',
				options: {
					browserWSEndpoint: 'ws://localhost:9222',
					protocolTimeout: 30000,
				},
			});
			const result = await nodeInstance.execute.call(mockExecuteFunctions);

			expect(puppeteer.connect).toHaveBeenCalledWith({
				browserWSEndpoint: 'ws://localhost:9222',
				protocolTimeout: 30000,
			});
			expect(puppeteer.launch).not.toHaveBeenCalled();
			expect(mockBrowser.pages).toHaveBeenCalled();
			expect(mockBrowser.newPage).not.toHaveBeenCalled();
			expect(mockBrowser.disconnect).toHaveBeenCalled();
			expect(mockBrowser.close).not.toHaveBeenCalled();
			expect(result[0][0].json).toHaveProperty('body', '<html><body>Test Content</body></html>');
		});

		it('should close page on error by default when launching a new browser', async () => {
			mockPage.goto.mockRejectedValue(new Error('Navigation failed'));
			const mockExecuteFunctions = createMockExecuteFunctions(
				{
					operation: 'getPageContent',
					url: 'https://fail.com',
					options: { closePageOnError: true, protocolTimeout: 30000 },
				},
				true, // continueOnFail
			);

			const result = await nodeInstance.execute.call(mockExecuteFunctions);

			expect(mockPage.goto).toHaveBeenCalled();
			expect(mockPage.close).toHaveBeenCalled();
			expect(result[0][0].json.error).toBe('Navigation failed');
			expect(mockBrowser.close).toHaveBeenCalled();
		});

		it('should keep page open on error when closePageOnError is false', async () => {
			mockPage.goto.mockRejectedValue(new Error('Navigation failed'));
			const mockExecuteFunctions = createMockExecuteFunctions(
				{
					operation: 'getPageContent',
					url: 'https://fail.com',
					options: {
						browserWSEndpoint: 'ws://localhost:9222',
						closePageOnError: false,
						protocolTimeout: 30000,
					},
				},
				true, // continueOnFail
			);

			const result = await nodeInstance.execute.call(mockExecuteFunctions);

			expect(mockPage.goto).toHaveBeenCalled();
			expect(mockPage.close).not.toHaveBeenCalled(); // Key assertion
			expect(result[0][0].json.error).toBe('Navigation failed');
			expect(mockBrowser.disconnect).toHaveBeenCalled();
		});

		it('should close page on error by default when using a persistent session', async () => {
			mockPage.goto.mockRejectedValue(new Error('Navigation failed'));
			const mockExecuteFunctions = createMockExecuteFunctions(
				{
					operation: 'getPageContent',
					url: 'https://fail.com',
					options: {
						browserWSEndpoint: 'ws://localhost:9222',
						protocolTimeout: 30000,
					},
				},
				true, // continueOnFail
			);

			const result = await nodeInstance.execute.call(mockExecuteFunctions);

			expect(mockPage.goto).toHaveBeenCalled();
			expect(mockPage.close).toHaveBeenCalled(); // Key assertion
			expect(result[0][0].json.error).toBe('Navigation failed');
			expect(mockBrowser.disconnect).toHaveBeenCalled();
		});
	});
});
