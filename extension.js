const vscode = require('vscode');
const fs = require('fs');
const path = require('path');

/**
 * @param {vscode.ExtensionContext} context
 */
function activate(context) {
    console.log('AI Agent UI Extension Activated!');

    let disposable = vscode.commands.registerCommand('my-js-ai-agent.openUI', () => {
        
        const panel = vscode.window.createWebviewPanel(
            'agentUI',
            'Test Data Generation Agent',
            vscode.ViewColumn.One,
            { 
                enableScripts: true, 
                retainContextWhenHidden: true 
            }
        );

        panel.webview.html = getWebviewContent();

        panel.webview.onDidReceiveMessage(async (message) => {
            
            // ==========================================
            // ACTION 1: FETCH LOCAL MANIFEST MARKDOWN FILES
            // ==========================================
            if (message.command === 'fetchLogicFiles') {
                try {
                    const uris = await vscode.workspace.findFiles('**/*.md', '**/node_modules/**');
                    
                    const filesData = await Promise.all(uris.map(async (uri) => {
                        const uint8Array = await vscode.workspace.fs.readFile(uri);
                        const content = new TextDecoder().decode(uint8Array); 
                        return {
                            path: uri.fsPath,
                            name: uri.path.split('/').pop(),
                            content: content
                        };
                    }));

                    panel.webview.postMessage({ command: 'receiveLogicFiles', files: filesData });

                } catch (error) {
                    console.error(error);
                    panel.webview.postMessage({ command: 'error', text: 'Failed to read workspace files.' });
                }
            }

            // ==========================================
            // ACTION 2: PARSE MD -> READ REFERENCED FILES -> RUN GEMINI
            // ==========================================
            if (message.command === 'generateScenarios') {
                try {
                    await vscode.window.withProgress({
                        location: vscode.ProgressLocation.Notification,
                        title: 'Agent is gathering code from referenced files...',
                        cancellable: true
                    }, async (progress, token) => {

                        // 1. Force Gemini model selection to completely bypass Copilot limits
                        // const models = await vscode.lm.selectChatModels({}); 
                        // const model = models.find(m => m.vendor.toLowerCase().includes('google') || m.family.toLowerCase().includes('gemini')) || models[0]; 
                        
                        // if (!model) {
                        //     panel.webview.postMessage({ command: 'error', text: 'No Gemini model found. Please ensure you are logged into Gemini Code Assist.' });
                        //     return;
                        // }


						// Request all available models
// 1. Fetch all chat models available in the current environment
const models = await vscode.lm.selectChatModels(); 

// 2. Log exactly what we found to the console for tracking
console.log("=== Lm Chat Model Discovery ===");
if (models && models.length > 0) {
    models.forEach((m, idx) => {
        console.log(`Model [${idx}]: Vendor="${m.vendor}" | Family="${m.family}" | ID="${m.id}"`);
    });
} else {
    console.log("⚠️ No models registered under vscode.lm api.");
}

// 3. Smart Search Strategy
// Look for Google, Gemini, or fall back to any available non-copilot model if Copilot is restricted
let model = models.find(m => 
    m.vendor.toLowerCase().includes('google') || 
    m.family.toLowerCase().includes('gemini') ||
    m.id.toLowerCase().includes('gemini')
);

// If no direct Gemini string matches but models exist, use the first available non-Copilot model
if (!model && models && models.length > 0) {
    model = models.find(m => !m.vendor.toLowerCase().includes('copilot'));
}

// 4. Ultimate Fail-safe Block
if (!model) {
    panel.webview.postMessage({ 
        command: 'error', 
        text: `❌ Active Language Model Bind Failed. Found ${models ? models.length : 0} total options. Please check your main window Debug Console tab for the full system map.` 
    });
    return;
}
                        // 2. Extract paths out of the Markdown content using a Regex (matches absolute paths, relative paths, or markdown links)
                        const mdContent = message.fileContent;
                        // RegEx to look for typical path strings or text inside `relative/path/to/file.ext`
                        const pathRegex = /(?:\[.*?\]\()?([a-zA-Z0-9_\-\.\/]+\.[a-zA-Z0-9]+)(?:\))?/g;
                        let match;
                        let referencedFilesContent = "";
                        
                        const workspaceFolder = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;

                        while ((match = pathRegex.exec(mdContent)) !== null) {
                            let extractedPath = match[1];
                            
                            // Clean up trailing punctuation if caught by regex
                            if (extractedPath.endsWith('.')) extractedPath = extractedPath.slice(0, -1);

                            // Skip standard markdown things that aren't source files
                            if (extractedPath.endsWith('.md') || extractedPath === 'index.html') continue;

                            // Resolve relative path to workspace absolute path
                            let absolutePath = extractedPath;
                            if (!path.isAbsolute(extractedPath) && workspaceFolder) {
                                absolutePath = path.resolve(workspaceFolder, extractedPath);
                            }

                            // Read the file if it exists on disk
                            if (fs.existsSync(absolutePath)) {
                                const fileData = fs.readFileSync(absolutePath, 'utf8');
                                referencedFilesContent += `\n--- File: ${extractedPath} ---\n${fileData}\n`;
                            }
                        }

                        if (!referencedFilesContent) {
                            panel.webview.postMessage({ 
                                command: 'error', 
                                text: 'No valid referenced files found or accessible from the markdown index.' 
                            });
                            return;
                        }

                        // Update progress bar
                        progress.report({ message: "Running Gemini model analysis..." });

                        // 3. Craft system prompt with the compiled source code logic
                        const promptText = `You are an elite Test Scenario Generation Agent.
                        
Read the following model logic extracted from the designated code files and generate minimal but comprehensive test scenarios. 
Make sure to cover all conditions, decision paths, and edge cases.

${referencedFilesContent}

Format your output precisely as requested for your management system backend integration.`;

                        const messages = [vscode.LanguageModelChatMessage.User(promptText)];
                        const response = await model.sendRequest(messages, {}, token);
                        
                        let fullText = '';
                        for await (const chunk of response.text) {
                            fullText += chunk;
                        }

                        panel.webview.postMessage({ command: 'aiCompleted', result: fullText });
                    });

                } catch (err) {
                    console.error(err);
                    let errorMessage = err instanceof Error ? err.message : String(err);
                    panel.webview.postMessage({ command: 'error', text: errorMessage });
                }
            }
        });
    });

    context.subscriptions.push(disposable);
}

function deactivate() {}

// ==========================================
// THE SINGLE-FILE FRONTEND (HTML + CSS + JS)
// ==========================================
function getWebviewContent() {
    return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Agent Dashboard</title>
    <style>
        body { 
            font-family: var(--vscode-font-family); 
            padding: 20px; 
            max-width: 800px; 
            margin: 0 auto; 
            color: var(--vscode-editor-foreground); 
            background-color: var(--vscode-editor-background); 
        }
        h1 { font-size: 24px; margin-bottom: 20px; }
        .status-box { 
            background: var(--vscode-editorWidget-background); 
            border: 1px solid var(--vscode-focusBorder);
            padding: 10px; 
            border-radius: 5px; 
            margin-bottom: 20px; 
            font-weight: bold;
        }
        button { 
            background: var(--vscode-button-background); 
            color: var(--vscode-button-foreground); 
            border: none; 
            padding: 10px 15px; 
            cursor: pointer; 
            border-radius: 2px;
            font-size: 14px;
        }
        button:hover { background: var(--vscode-button-hoverBackground); }
        .file-item {
            border: 1px solid var(--vscode-panel-border);
            padding: 15px;
            margin-bottom: 10px;
            border-radius: 4px;
            display: flex;
            justify-content: space-between;
            align-items: center;
        }
        .file-info h3 { margin: 0 0 5px 0; font-size: 16px; }
        .file-info p { margin: 0; font-size: 12px; opacity: 0.7; }
        pre { 
            background: var(--vscode-textCodeBlock-background); 
            padding: 15px; 
            border-radius: 5px; 
            overflow-x: auto; 
            white-space: pre-wrap;
        }
        .hidden { display: none; }
    </style>
</head>
<body>
    <h1>Test Data Generation Agent</h1>
    
    <div class="status-box" id="statusBox">Status: Idle</div>

    <button id="scanBtn" style="margin-bottom: 20px;">🔍 Scan Workspace for Manifest Files (.md)</button>

    <div id="fileContainer" class="hidden">
        <h2>Select Manifest File:</h2>
        <div id="fileList"></div>
    </div>

    <div id="resultContainer" class="hidden">
        <h2>Agent Output (Gemini Engine):</h2>
        <pre id="aiResult"></pre>
        <button id="saveBtn" style="width: 100%; background: #28a745;">💾 Save Scenarios to SQLite Database</button>
    </div>

    <script>
        const vscode = acquireVsCodeApi();
        
        const statusBox = document.getElementById('statusBox');
        const fileContainer = document.getElementById('fileContainer');
        const fileList = document.getElementById('fileList');
        const resultContainer = document.getElementById('resultContainer');
        const aiResult = document.getElementById('aiResult');
        
        let currentAiOutput = "";

        document.getElementById('scanBtn').addEventListener('click', () => {
            statusBox.innerText = 'Status: Scanning workspace for .md manifests...';
            vscode.postMessage({ command: 'fetchLogicFiles' });
        });

        document.getElementById('saveBtn').addEventListener('click', async () => {
            statusBox.innerText = 'Status: 💾 Saving to SQLite via FastAPI...';
            try {
                const response = await fetch('http://localhost:8000/api/scenarios', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ raw_ai_output: currentAiOutput })
                });
                
                if (response.ok) {
                    statusBox.innerText = 'Status: ✅ Successfully saved to Management System!';
                } else {
                    statusBox.innerText = 'Status: ❌ Backend rejected the save request.';
                }
            } catch (error) {
                statusBox.innerText = 'Status: ❌ Backend connection error. Is FastAPI running on port 8000?';
            }
        });

        window.addEventListener('message', event => {
            const message = event.data;
            
            if (message.command === 'receiveLogicFiles') {
                statusBox.innerText = \`Status: Found \${message.files.length} manifest file(s).\`;
                fileList.innerHTML = ''; 
                
                if (message.files.length > 0) {
                    fileContainer.classList.remove('hidden');
                    
                    message.files.forEach(file => {
                        const div = document.createElement('div');
                        div.className = 'file-item';
                        
                        div.innerHTML = \`
                            <div class="file-info">
                                <h3>\${file.name}</h3>
                                <p>\${file.path}</p>
                            </div>
                            <button class="generate-btn">Explore Links & Run Agent</button>
                        \`;

                        div.querySelector('.generate-btn').addEventListener('click', () => {
                            statusBox.innerText = 'Status: 🧠 Agent is parsing referenced source files via Gemini...';
                            resultContainer.classList.add('hidden');
                            vscode.postMessage({ 
                                command: 'generateScenarios', 
                                fileContent: file.content 
                            });
                        });

                        fileList.appendChild(div);
                    });
                }
            }
            else if (message.command === 'aiCompleted') {
                statusBox.innerText = 'Status: ✅ Gemini Generation Complete!';
                currentAiOutput = message.result;
                aiResult.innerText = currentAiOutput;
                resultContainer.classList.remove('hidden');
            }
            else if (message.command === 'error') {
                statusBox.innerText = \`Status: \${message.text}\`;
            }
        });
    </script>
</body>
</html>`;
}

module.exports = {
    activate,
    deactivate
};