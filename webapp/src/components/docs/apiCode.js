// Request examples for the API Code Builder (Docs tab): one snippet per endpoint
// and language, filtered to the chosen auth type.
export function getApiCode({ baseUrl, endpoint: apiBuilderEndpoint, lang: apiBuilderLang, authType: apiBuilderAuthType }) {
        const endpoint = apiBuilderEndpoint || '/api/chat';
        const lang = apiBuilderLang || 'curl';

        const examples = {
            '/api/chat': {
                curl: `# Bearer Token Authentication
curl -k -X POST ${baseUrl}/api/chat \\
  -H "Authorization: Bearer your_bearer_token" \\
  -H "Content-Type: application/json" \\
  -d '{
    "message": "Explain quantum computing"
  }'

# OR API Key + Secret Authentication
curl -k -X POST ${baseUrl}/api/chat \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret" \\
  -H "Content-Type: application/json" \\
  -d '{
    "message": "Explain quantum computing"
  }'`,
                python: `import requests

# Bearer Token Authentication
response = requests.post(
    '${baseUrl}/api/chat',
    headers={
        'Authorization': 'Bearer your_bearer_token',
        'Content-Type': 'application/json'
    },
    json={
        'message': 'Explain quantum computing'
    },
    verify=False  # For self-signed certificates
)

# OR API Key + Secret Authentication
response = requests.post(
    '${baseUrl}/api/chat',
    headers={
        'X-API-Key': 'your_api_key',
        'X-API-Secret': 'your_api_secret',
        'Content-Type': 'application/json'
    },
    json={
        'message': 'Explain quantum computing'
    },
    verify=False  # For self-signed certificates
)

result = response.json()
print(result['response'])`,
                powershell: `# Bearer Token Authentication
$headers = @{
    "Authorization" = "Bearer your_bearer_token"
    "Content-Type" = "application/json"
}

# OR API Key + Secret Authentication
$headers = @{
    "X-API-Key" = "your_api_key"
    "X-API-Secret" = "your_api_secret"
    "Content-Type" = "application/json"
}

$body = @{
    message = "Explain quantum computing"
} | ConvertTo-Json

$response = Invoke-RestMethod -Uri "${baseUrl}/api/chat" -Method Post -Headers $headers -Body $body
Write-Output $response.response`,
                javascript: `// Bearer Token Authentication
fetch('${baseUrl}/api/chat', {
  method: 'POST',
  headers: {
    'Authorization': 'Bearer your_bearer_token',
    'Content-Type': 'application/json'
  },
  body: JSON.stringify({
    message: 'Explain quantum computing'
  })
})
.then(res => res.json())
.then(data => console.log(data.response))
.catch(err => console.error(err));

// OR API Key + Secret Authentication
fetch('${baseUrl}/api/chat', {
  method: 'POST',
  headers: {
    'X-API-Key': 'your_api_key',
    'X-API-Secret': 'your_api_secret',
    'Content-Type': 'application/json'
  },
  body: JSON.stringify({
    message: 'Explain quantum computing'
  })
})
.then(res => res.json())
.then(data => console.log(data.response))
.catch(err => console.error(err));`
            },
            '/api/complete': {
                curl: `# Bearer Token Authentication
curl -k -X POST ${baseUrl}/api/complete \\
  -H "Authorization: Bearer your_bearer_token" \\
  -H "Content-Type: application/json" \\
  -d '{
    "prompt": "The capital of France is"
  }'

# OR API Key + Secret Authentication
curl -k -X POST ${baseUrl}/api/complete \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret" \\
  -H "Content-Type: application/json" \\
  -d '{
    "prompt": "The capital of France is"
  }'`,
                python: `import requests

# Bearer Token Authentication
response = requests.post(
    '${baseUrl}/api/complete',
    headers={
        'Authorization': 'Bearer your_bearer_token',
        'Content-Type': 'application/json'
    },
    json={
        'prompt': 'The capital of France is'
    },
    verify=False  # For self-signed certificates
)

# OR API Key + Secret Authentication
response = requests.post(
    '${baseUrl}/api/complete',
    headers={
        'X-API-Key': 'your_api_key',
        'X-API-Secret': 'your_api_secret',
        'Content-Type': 'application/json'
    },
    json={
        'prompt': 'The capital of France is'
    },
    verify=False  # For self-signed certificates
)

result = response.json()
print(result['completion'])`,
                powershell: `# Bearer Token Authentication
$headers = @{
    "Authorization" = "Bearer your_bearer_token"
    "Content-Type" = "application/json"
}

# OR API Key + Secret Authentication
$headers = @{
    "X-API-Key" = "your_api_key"
    "X-API-Secret" = "your_api_secret"
    "Content-Type" = "application/json"
}

$body = @{
    prompt = "The capital of France is"
} | ConvertTo-Json

$response = Invoke-RestMethod -Uri "${baseUrl}/api/complete" -Method Post -Headers $headers -Body $body
Write-Output $response.completion`,
                javascript: `// Bearer Token Authentication
fetch('${baseUrl}/api/complete', {
  method: 'POST',
  headers: {
    'Authorization': 'Bearer your_bearer_token',
    'Content-Type': 'application/json'
  },
  body: JSON.stringify({
    prompt: 'The capital of France is'
  })
})
.then(res => res.json())
.then(data => console.log(data.completion))
.catch(err => console.error(err));

// OR API Key + Secret Authentication
fetch('${baseUrl}/api/complete', {
  method: 'POST',
  headers: {
    'X-API-Key': 'your_api_key',
    'X-API-Secret': 'your_api_secret',
    'Content-Type': 'application/json'
  },
  body: JSON.stringify({
    prompt: 'The capital of France is'
  })
})
.then(res => res.json())
.then(data => console.log(data.completion))
.catch(err => console.error(err));`
            },
            '/api/models': {
                curl: `# Bearer Token Authentication
curl -k -X GET ${baseUrl}/api/models \\
  -H "Authorization: Bearer your_bearer_token"

# OR API Key + Secret Authentication
curl -k -X GET ${baseUrl}/api/models \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret"`,
                python: `import requests

# Bearer Token Authentication
response = requests.get(
    '${baseUrl}/api/models',
    headers={
        'Authorization': 'Bearer your_bearer_token'
    },
    verify=False  # For self-signed certificates
)

# OR API Key + Secret Authentication
response = requests.get(
    '${baseUrl}/api/models',
    headers={
        'X-API-Key': 'your_api_key',
        'X-API-Secret': 'your_api_secret'
    },
    verify=False  # For self-signed certificates
)

models = response.json()
for model in models:
    print(f"{model['name']}: {model['status']}")`,
                powershell: `# Bearer Token Authentication
$headers = @{
    "Authorization" = "Bearer your_bearer_token"
}

# OR API Key + Secret Authentication
$headers = @{
    "X-API-Key" = "your_api_key"
    "X-API-Secret" = "your_api_secret"
}

$response = Invoke-RestMethod -Uri "${baseUrl}/api/models" -Method Get -Headers $headers
$response | ForEach-Object { Write-Output "$($_.name): $($_.status)" }`,
                javascript: `// Bearer Token Authentication
fetch('${baseUrl}/api/models', {
  method: 'GET',
  headers: {
    'Authorization': 'Bearer your_bearer_token'
  }
})
.then(res => res.json())
.then(models => models.forEach(m => console.log(\`\${m.name}: \${m.status}\`)))
.catch(err => console.error(err));

// OR API Key + Secret Authentication
fetch('${baseUrl}/api/models', {
  method: 'GET',
  headers: {
    'X-API-Key': 'your_api_key',
    'X-API-Secret': 'your_api_secret'
  }
})
.then(res => res.json())
.then(models => models.forEach(m => console.log(\`\${m.name}: \${m.status}\`)))
.catch(err => console.error(err));`
            },
            '/api/models/pull': {
                curl: `# Bearer Token Authentication
curl -k -X POST ${baseUrl}/api/models/pull \\
  -H "Authorization: Bearer your_bearer_token" \\
  -H "Content-Type: application/json" \\
  -d '{
    "ggufRepo": "TheBloke/Llama-2-7B-GGUF",
    "ggufFile": "llama-2-7b.Q4_K_M.gguf"
  }'

# OR API Key + Secret Authentication
curl -k -X POST ${baseUrl}/api/models/pull \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret" \\
  -H "Content-Type: application/json" \\
  -d '{
    "ggufRepo": "TheBloke/Llama-2-7B-GGUF",
    "ggufFile": "llama-2-7b.Q4_K_M.gguf"
  }'`,
                python: `import requests

# Bearer Token Authentication
response = requests.post(
    '${baseUrl}/api/models/pull',
    headers={
        'Authorization': 'Bearer your_bearer_token',
        'Content-Type': 'application/json'
    },
    json={
        'ggufRepo': 'TheBloke/Llama-2-7B-GGUF',
        'ggufFile': 'llama-2-7b.Q4_K_M.gguf'
    },
    verify=False  # For self-signed certificates
)

# OR API Key + Secret Authentication
response = requests.post(
    '${baseUrl}/api/models/pull',
    headers={
        'X-API-Key': 'your_api_key',
        'X-API-Secret': 'your_api_secret',
        'Content-Type': 'application/json'
    },
    json={
        'ggufRepo': 'TheBloke/Llama-2-7B-GGUF',
        'ggufFile': 'llama-2-7b.Q4_K_M.gguf'
    },
    verify=False  # For self-signed certificates
)

result = response.json()
print(result['message'])`,
                powershell: `# Bearer Token Authentication
$headers = @{
    "Authorization" = "Bearer your_bearer_token"
    "Content-Type" = "application/json"
}

# OR API Key + Secret Authentication
$headers = @{
    "X-API-Key" = "your_api_key"
    "X-API-Secret" = "your_api_secret"
    "Content-Type" = "application/json"
}

$body = @{
    ggufRepo = "TheBloke/Llama-2-7B-GGUF"
    ggufFile = "llama-2-7b.Q4_K_M.gguf"
} | ConvertTo-Json

$response = Invoke-RestMethod -Uri "${baseUrl}/api/models/pull" -Method Post -Headers $headers -Body $body
Write-Output $response.message`,
                javascript: `// Bearer Token Authentication
fetch('${baseUrl}/api/models/pull', {
  method: 'POST',
  headers: {
    'Authorization': 'Bearer your_bearer_token',
    'Content-Type': 'application/json'
  },
  body: JSON.stringify({
    ggufRepo: 'TheBloke/Llama-2-7B-GGUF',
    ggufFile: 'llama-2-7b.Q4_K_M.gguf'
  })
})
.then(res => res.json())
.then(data => console.log(data.message))
.catch(err => console.error(err));

// OR API Key + Secret Authentication
fetch('${baseUrl}/api/models/pull', {
  method: 'POST',
  headers: {
    'X-API-Key': 'your_api_key',
    'X-API-Secret': 'your_api_secret',
    'Content-Type': 'application/json'
  },
  body: JSON.stringify({
    ggufRepo: 'TheBloke/Llama-2-7B-GGUF',
    ggufFile: 'llama-2-7b.Q4_K_M.gguf'
  })
})
.then(res => res.json())
.then(data => console.log(data.message))
.catch(err => console.error(err));`
            },
            '/api/models/:name': {
                curl: `# WARNING: deletes the model's files from disk (stops any running instance first)
# Bearer Token Authentication
curl -k -X DELETE ${baseUrl}/api/models/Llama-2-7B-GGUF \\
  -H "Authorization: Bearer your_bearer_token"

# OR API Key + Secret Authentication
curl -k -X DELETE ${baseUrl}/api/models/Llama-2-7B-GGUF \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret"`,
                python: `import requests

# Bearer Token Authentication
response = requests.delete(
    '${baseUrl}/api/models/Llama-2-7B-GGUF',
    headers={
        'Authorization': 'Bearer your_bearer_token'
    }
)

# OR API Key + Secret Authentication
response = requests.delete(
    '${baseUrl}/api/models/Llama-2-7B-GGUF',
    headers={
        'X-API-Key': 'your_api_key',
        'X-API-Secret': 'your_api_secret'
    }
)

result = response.json()
print(result['message'])`,
                powershell: `# Bearer Token Authentication
$headers = @{
    "Authorization" = "Bearer your_bearer_token"
}

# OR API Key + Secret Authentication
$headers = @{
    "X-API-Key" = "your_api_key"
    "X-API-Secret" = "your_api_secret"
}

$response = Invoke-RestMethod -Uri "${baseUrl}/api/models/Llama-2-7B-GGUF" -Method Delete -Headers $headers
Write-Output $response.message`,
                javascript: `// Bearer Token Authentication
fetch('${baseUrl}/api/models/Llama-2-7B-GGUF', {
  method: 'DELETE',
  headers: {
    'Authorization': 'Bearer your_bearer_token'
  }
})
.then(res => res.json())
.then(data => console.log(data.message))
.catch(err => console.error(err));

// OR API Key + Secret Authentication
fetch('${baseUrl}/api/models/Llama-2-7B-GGUF', {
  method: 'DELETE',
  headers: {
    'X-API-Key': 'your_api_key',
    'X-API-Secret': 'your_api_secret'
  }
})
.then(res => res.json())
.then(data => console.log(data.message))
.catch(err => console.error(err));`
            },
            '/api/sglang/instances': {
                curl: `# Bearer Token Authentication
curl -k -X GET ${baseUrl}/api/sglang/instances \\
  -H "Authorization: Bearer your_bearer_token"

# OR API Key + Secret Authentication
curl -k -X GET ${baseUrl}/api/sglang/instances \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret"`,
                python: `import requests

# Bearer Token Authentication
response = requests.get(
    '${baseUrl}/api/sglang/instances',
    headers={
        'Authorization': 'Bearer your_bearer_token'
    }
)

# OR API Key + Secret Authentication
response = requests.get(
    '${baseUrl}/api/sglang/instances',
    headers={
        'X-API-Key': 'your_api_key',
        'X-API-Secret': 'your_api_secret'
    }
)

instances = response.json()
for instance in instances:
    print(f"{instance['name']}: {instance['status']} on port {instance['port']}")`,
                powershell: `# Bearer Token Authentication
$headers = @{
    "Authorization" = "Bearer your_bearer_token"
}

# OR API Key + Secret Authentication
$headers = @{
    "X-API-Key" = "your_api_key"
    "X-API-Secret" = "your_api_secret"
}

$response = Invoke-RestMethod -Uri "${baseUrl}/api/sglang/instances" -Method Get -Headers $headers
$response | ForEach-Object { Write-Output "$($_.name): $($_.status) on port $($_.port)" }`,
                javascript: `// Bearer Token Authentication
fetch('${baseUrl}/api/sglang/instances', {
  method: 'GET',
  headers: {
    'Authorization': 'Bearer your_bearer_token'
  }
})
.then(res => res.json())
.then(instances => instances.forEach(i => console.log(\`\${i.name}: \${i.status} on port \${i.port}\`)))
.catch(err => console.error(err));

// OR API Key + Secret Authentication
fetch('${baseUrl}/api/sglang/instances', {
  method: 'GET',
  headers: {
    'X-API-Key': 'your_api_key',
    'X-API-Secret': 'your_api_secret'
  }
})
.then(res => res.json())
.then(instances => instances.forEach(i => console.log(\`\${i.name}: \${i.status} on port \${i.port}\`)))
.catch(err => console.error(err));`
            },
            '/api/sglang/instances/:name': {
                curl: `# Bearer Token Authentication
curl -k -X DELETE ${baseUrl}/api/sglang/instances/Llama-2-7B-GGUF \\
  -H "Authorization: Bearer your_bearer_token"

# OR API Key + Secret Authentication
curl -k -X DELETE ${baseUrl}/api/sglang/instances/Llama-2-7B-GGUF \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret"`,
                python: `import requests

# Bearer Token Authentication
response = requests.delete(
    '${baseUrl}/api/sglang/instances/Llama-2-7B-GGUF',
    headers={
        'Authorization': 'Bearer your_bearer_token'
    }
)

# OR API Key + Secret Authentication
response = requests.delete(
    '${baseUrl}/api/sglang/instances/Llama-2-7B-GGUF',
    headers={
        'X-API-Key': 'your_api_key',
        'X-API-Secret': 'your_api_secret'
    }
)

result = response.json()
print(result['message'])`,
                powershell: `# Bearer Token Authentication
$headers = @{
    "Authorization" = "Bearer your_bearer_token"
}

# OR API Key + Secret Authentication
$headers = @{
    "X-API-Key" = "your_api_key"
    "X-API-Secret" = "your_api_secret"
}

$response = Invoke-RestMethod -Uri "${baseUrl}/api/sglang/instances/Llama-2-7B-GGUF" -Method Delete -Headers $headers
Write-Output $response.message`,
                javascript: `// Bearer Token Authentication
fetch('${baseUrl}/api/sglang/instances/Llama-2-7B-GGUF', {
  method: 'DELETE',
  headers: {
    'Authorization': 'Bearer your_bearer_token'
  }
})
.then(res => res.json())
.then(data => console.log(data.message))
.catch(err => console.error(err));

// OR API Key + Secret Authentication
fetch('${baseUrl}/api/sglang/instances/Llama-2-7B-GGUF', {
  method: 'DELETE',
  headers: {
    'X-API-Key': 'your_api_key',
    'X-API-Secret': 'your_api_secret'
  }
})
.then(res => res.json())
.then(data => console.log(data.message))
.catch(err => console.error(err));`
            },
            // ============================================================================
            // STREAMING CHAT
            // ============================================================================
            '/api/chat/stream': {
                curl: `# Streaming Chat with Server-Sent Events
# Bearer Token Authentication
curl -k -N -X POST ${baseUrl}/api/chat/stream \\
  -H "Authorization: Bearer your_bearer_token" \\
  -H "Content-Type: application/json" \\
  -d '{
    "message": "Write a short poem about coding",
    "maxTokens": 500
  }'

# OR API Key + Secret Authentication
curl -k -N -X POST ${baseUrl}/api/chat/stream \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret" \\
  -H "Content-Type: application/json" \\
  -d '{
    "message": "Write a short poem about coding",
    "maxTokens": 500
  }'

# With Map-Reduce Chunking for Large Content
# chunkingStrategy options: "auto" (default), "map-reduce", "truncate", "none"
curl -k -N -X POST ${baseUrl}/api/chat/stream \\
  -H "Authorization: Bearer your_bearer_token" \\
  -H "Content-Type: application/json" \\
  -d '{
    "messages": [
      {"role": "user", "content": "Analyze this large document..."}
    ],
    "maxTokens": 2000,
    "chunkingStrategy": "map-reduce"
  }'

# Normal turns stream {"token":"…","choices":[{"delta":{"content":"…","reasoning":"…"}}]}
# frames; tool calls arrive as {"type":"tool_executing",…} / {"type":"tool_result",…};
# the turn ends with {"done":true,…} and data: [DONE].
#
# SSE Events for Map-Reduce:
# - {"type":"chunking_progress","phase":"starting","message":"Splitting content into chunks for parallel processing...","totalTokens":N}
# - {"type":"chunking_progress","phase":"chunking","totalChunks":3,"totalTokens":N}
# - {"type":"chunking_progress","phase":"map","totalChunks":3,"completedChunks":1,"failedChunks":0}
# - {"type":"chunking_progress","phase":"reduce","totalChunks":3,"completedChunks":3}
# - {"type":"chunking_progress","phase":"complete",…}
# - {"done":true,"mapReduce":{"enabled":true,"chunkCount":3,"synthesized":true,"failedChunks":0}}
#
# AIMem Compression (when compressMemory enabled on model instance):
# Final event includes: {"aimem":{"compressed":true,"tokensSaved":N,"reductionPct":N}}`,
                python: `import requests
import json

# Streaming Chat - Process tokens as they arrive
def stream_chat(message, bearer_token, chunking_strategy='auto'):
    response = requests.post(
        '${baseUrl}/api/chat/stream',
        headers={
            'Authorization': f'Bearer {bearer_token}',
            'Content-Type': 'application/json'
        },
        json={
            'message': message,
            'maxTokens': 500,
            'chunkingStrategy': chunking_strategy  # 'auto', 'map-reduce', 'truncate', 'none'
        },
        stream=True,
        verify=False
    )

    for line in response.iter_lines():
        if line:
            line = line.decode('utf-8')
            if line.startswith('data: '):
                data = line[6:]  # Remove 'data: ' prefix
                if data == '[DONE]':
                    break
                chunk = json.loads(data)

                # Handle map-reduce progress events
                if chunk.get('type') == 'chunking_progress':
                    phase = chunk.get('phase')
                    msg = chunk.get('message', '')
                    print(f'[{phase}] {msg}')
                    continue

                # Handle map-reduce completion info
                if chunk.get('mapReduce', {}).get('enabled'):
                    mr = chunk['mapReduce']
                    print(f'\\n[Processed {mr["chunkCount"]} chunks, synthesized={mr["synthesized"]}]')

                # Handle content tokens
                delta = chunk.get('choices', [{}])[0].get('delta', {})
                if delta.get('content'):
                    print(delta['content'], end='', flush=True)
    print()  # Final newline

stream_chat('Write a short poem about coding', 'your_bearer_token')`,
                powershell: `# PowerShell doesn't handle SSE natively well
# Use the non-streaming /api/chat endpoint instead
# Or use Python/JavaScript for streaming

$headers = @{
    "Authorization" = "Bearer your_bearer_token"
    "Content-Type" = "application/json"
}

$body = @{
    message = "Write a short poem about coding"
    maxTokens = 500
} | ConvertTo-Json

# Non-streaming alternative
$response = Invoke-RestMethod -Uri "${baseUrl}/api/chat" -Method Post -Headers $headers -Body $body
Write-Output $response.response`,
                javascript: `// Streaming Chat with EventSource-like handling
async function streamChat(message, bearerToken, chunkingStrategy = 'auto') {
  const response = await fetch('${baseUrl}/api/chat/stream', {
    method: 'POST',
    headers: {
      'Authorization': \`Bearer \${bearerToken}\`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      message: message,
      maxTokens: 500,
      chunkingStrategy: chunkingStrategy  // 'auto', 'map-reduce', 'truncate', 'none'
    })
  });

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let fullResponse = '';
  let buf = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    // A frame can span two reads: keep the unfinished last line for the next one.
    buf += decoder.decode(value, { stream: true });
    const lines = buf.split('\\n');
    buf = lines.pop();

    for (const line of lines) {
      if (line.startsWith('data: ')) {
        const data = line.slice(6);
        if (data === '[DONE]') continue;
        try {
          const parsed = JSON.parse(data);

          // Handle map-reduce progress events
          if (parsed.type === 'chunking_progress') {
            console.log(\`[Map-Reduce] \${parsed.phase}: \${parsed.message || ''}\`);
            continue;
          }

          // Handle map-reduce completion info
          if (parsed.mapReduce?.enabled) {
            const mr = parsed.mapReduce;
            console.log(\`[Processed \${mr.chunkCount} chunks, synthesized=\${mr.synthesized}]\`);
          }

          // Handle content tokens
          const content = parsed.choices?.[0]?.delta?.content;
          if (content) {
            process.stdout.write(content); // Node.js
            // Or: document.body.innerHTML += content; // Browser
            fullResponse += content;
          }
        } catch (e) {}
      }
    }
  }
  console.log('\\nFull response:', fullResponse);
}

streamChat('Write a short poem about coding', 'your_bearer_token');`
            },
            // ============================================================================
            // AUTHENTICATION
            // ============================================================================
            '/api/auth/has-users': {
                curl: `# Check if any users exist (for first admin setup)
curl -k -X GET ${baseUrl}/api/auth/has-users`,
                python: `import requests

# Answers only on an unclaimed server; returns 404 once any account exists
response = requests.get(
    '${baseUrl}/api/auth/has-users',
    verify=False
)

result = response.json()
if result['hasUsers']:
    print("Users exist - registration requires pre-registered email")
else:
    print("No users - first registration becomes admin")`,
                powershell: `$response = Invoke-RestMethod -Uri "${baseUrl}/api/auth/has-users" -Method Get
if ($response.hasUsers) {
    Write-Output "Users exist - registration requires pre-registered email"
} else {
    Write-Output "No users - first registration becomes admin"
}`,
                javascript: `fetch('${baseUrl}/api/auth/has-users')
.then(res => res.json())
.then(data => {
  if (data.hasUsers) {
    console.log('Users exist - registration requires pre-registered email');
  } else {
    console.log('No users - first registration becomes admin');
  }
})
.catch(err => console.error(err));`
            },
            '/api/auth/register': {
                curl: `# Register a new user account
# First user becomes admin, subsequent users need pre-registered email
curl -k -X POST ${baseUrl}/api/auth/register \\
  -H "Content-Type: application/json" \\
  -d '{
    "username": "newuser",
    "email": "user@example.com",
    "password": "securepassword123"
  }'`,
                python: `import requests

response = requests.post(
    '${baseUrl}/api/auth/register',
    json={
        'username': 'newuser',
        'email': 'user@example.com',
        'password': 'securepassword123'
    },
    verify=False
)

result = response.json()
if response.status_code == 201:
    print(f"User created: {result['user']['username']}")
    if result.get('isFirstUser'):
        print("This is the admin account!")
else:
    print(f"Error: {result['error']}")`,
                powershell: `$body = @{
    username = "newuser"
    email = "user@example.com"
    password = "securepassword123"
} | ConvertTo-Json

$response = Invoke-RestMethod -Uri "${baseUrl}/api/auth/register" -Method Post -Body $body -ContentType "application/json"
Write-Output "User created: $($response.user.username)"`,
                javascript: `fetch('${baseUrl}/api/auth/register', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    username: 'newuser',
    email: 'user@example.com',
    password: 'securepassword123'
  })
})
.then(res => res.json())
.then(data => {
  console.log('User created:', data.user?.username);
  if (data.isFirstUser) console.log('This is the admin account!');
})
.catch(err => console.error(err));`
            },
            '/api/auth/login': {
                curl: `# Login and get session cookie
curl -k -c cookies.txt -X POST ${baseUrl}/api/auth/login \\
  -H "Content-Type: application/json" \\
  -d '{
    "username": "youruser",
    "password": "yourpassword"
  }'`,
                python: `import requests

session = requests.Session()
response = session.post(
    '${baseUrl}/api/auth/login',
    json={
        'username': 'youruser',
        'password': 'yourpassword'
    },
    verify=False
)

if response.status_code == 200:
    print("Login successful!")
    # Session cookies are stored in session object
    # Use session for subsequent requests
    models = session.get('${baseUrl}/api/models', verify=False)
    print(models.json())`,
                powershell: `$session = New-Object Microsoft.PowerShell.Commands.WebRequestSession

$body = @{
    username = "youruser"
    password = "yourpassword"
} | ConvertTo-Json

$response = Invoke-RestMethod -Uri "${baseUrl}/api/auth/login" -Method Post -Body $body -ContentType "application/json" -WebSession $session
Write-Output "Login successful!"`,
                javascript: `fetch('${baseUrl}/api/auth/login', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  credentials: 'include',  // Important for session cookies
  body: JSON.stringify({
    username: 'youruser',
    password: 'yourpassword'
  })
})
.then(res => res.json())
.then(data => console.log('Login successful:', data.user?.username))
.catch(err => console.error(err));`
            },
            '/api/auth/reset-password': {
                curl: `# Self-service password reset (requires username, email, current password)
curl -k -X POST ${baseUrl}/api/auth/reset-password \\
  -H "Content-Type: application/json" \\
  -d '{
    "username": "youruser",
    "email": "your@email.com",
    "currentPassword": "oldpassword",
    "newPassword": "newpassword123"
  }'`,
                python: `import requests

response = requests.post(
    '${baseUrl}/api/auth/reset-password',
    json={
        'username': 'youruser',
        'email': 'your@email.com',
        'currentPassword': 'oldpassword',
        'newPassword': 'newpassword123'
    },
    verify=False
)

if response.status_code == 200:
    print("Password reset successful!")
else:
    print(f"Error: {response.json()['error']}")`,
                powershell: `$body = @{
    username = "youruser"
    email = "your@email.com"
    currentPassword = "oldpassword"
    newPassword = "newpassword123"
} | ConvertTo-Json

$response = Invoke-RestMethod -Uri "${baseUrl}/api/auth/reset-password" -Method Post -Body $body -ContentType "application/json"
Write-Output "Password reset successful!"`,
                javascript: `fetch('${baseUrl}/api/auth/reset-password', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    username: 'youruser',
    email: 'your@email.com',
    currentPassword: 'oldpassword',
    newPassword: 'newpassword123'
  })
})
.then(res => res.json())
.then(data => console.log(data.success ? 'Password reset!' : data.error))
.catch(err => console.error(err));`
            },
            // ============================================================================
            // USER MANAGEMENT (Admin Only)
            // ============================================================================
            // ============================================================================
            // WEB SEARCH
            // ============================================================================
            '/api/search': {
                curl: `# Bearer Token Authentication
curl -k -G "${baseUrl}/api/search" \\
  -H "Authorization: Bearer your_bearer_token" \\
  --data-urlencode "q=latest AI news" \\
  --data-urlencode "limit=10" \\
  --data-urlencode "fetchContent=true" \\
  --data-urlencode "contentLimit=3"

# OR API Key + Secret Authentication
curl -k -G "${baseUrl}/api/search" \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret" \\
  --data-urlencode "q=latest AI news" \\
  --data-urlencode "limit=10"`,
                python: `import requests

# Bearer Token Authentication
response = requests.get(
    '${baseUrl}/api/search',
    headers={
        'Authorization': 'Bearer your_bearer_token'
    },
    params={
        'q': 'latest AI news',
        'limit': 10,
        'fetchContent': 'true',
        'contentLimit': 3
    },
    verify=False
)

# OR API Key + Secret Authentication
response = requests.get(
    '${baseUrl}/api/search',
    headers={
        'X-API-Key': 'your_api_key',
        'X-API-Secret': 'your_api_secret'
    },
    params={
        'q': 'latest AI news',
        'limit': 10
    },
    verify=False
)

results = response.json()
print(f"Found {results['count']} results")
for r in results['results']:
    print(f"- {r['title']}: {r['url']}")`,
                powershell: `# Bearer Token Authentication
$headers = @{
    "Authorization" = "Bearer your_bearer_token"
}

# OR API Key + Secret Authentication
$headers = @{
    "X-API-Key" = "your_api_key"
    "X-API-Secret" = "your_api_secret"
}

$params = @{
    q = "latest AI news"
    limit = 10
    fetchContent = "true"
    contentLimit = 3
}

$query = ($params.GetEnumerator() | ForEach-Object { "$($_.Key)=$([uri]::EscapeDataString($_.Value))" }) -join "&"
$response = Invoke-RestMethod -Uri "${baseUrl}/api/search?$query" -Headers $headers
Write-Output "Found $($response.count) results"
$response.results | ForEach-Object { Write-Output "- $($_.title): $($_.url)" }`,
                javascript: `// Bearer Token Authentication
const params = new URLSearchParams({
  q: 'latest AI news',
  limit: 10,
  fetchContent: true,
  contentLimit: 3
});

fetch(\`${baseUrl}/api/search?\${params}\`, {
  headers: { 'Authorization': 'Bearer your_bearer_token' }
})
.then(res => res.json())
.then(data => {
  console.log(\`Found \${data.count} results\`);
  data.results.forEach(r => console.log(\`- \${r.title}: \${r.url}\`));
})
.catch(err => console.error(err));

// OR API Key + Secret Authentication
fetch(\`${baseUrl}/api/search?\${params}\`, {
  headers: {
    'X-API-Key': 'your_api_key',
    'X-API-Secret': 'your_api_secret'
  }
})
.then(res => res.json())
.then(data => {
  console.log(\`Found \${data.count} results\`);
  data.results.forEach(r => console.log(\`- \${r.title}: \${r.url}\`));
})
.catch(err => console.error(err));`
            },
            // ============================================================================
            // URL FETCH (Chat Feature)
            // ============================================================================
            '/api/url/fetch': {
                curl: `# Bearer Token Authentication
curl -k -X POST ${baseUrl}/api/url/fetch \\
  -H "Authorization: Bearer your_bearer_token" \\
  -H "Content-Type: application/json" \\
  -d '{
    "urls": ["https://example.com/article", "https://example.org/page"],
    "maxLength": 4000,
    "timeout": 15000
  }'

# OR API Key + Secret Authentication
curl -k -X POST ${baseUrl}/api/url/fetch \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret" \\
  -H "Content-Type: application/json" \\
  -d '{
    "urls": ["https://example.com/article", "https://example.org/page"],
    "maxLength": 4000,
    "timeout": 15000
  }'`,
                python: `import requests

# Bearer Token Authentication
response = requests.post(
    '${baseUrl}/api/url/fetch',
    headers={
        'Authorization': 'Bearer your_bearer_token',
        'Content-Type': 'application/json'
    },
    json={
        'urls': ['https://example.com/article', 'https://example.org/page'],
        'maxLength': 4000,
        'timeout': 15000
    },
    verify=False
)

# OR API Key + Secret Authentication
response = requests.post(
    '${baseUrl}/api/url/fetch',
    headers={
        'X-API-Key': 'your_api_key',
        'X-API-Secret': 'your_api_secret',
        'Content-Type': 'application/json'
    },
    json={
        'urls': ['https://example.com/article', 'https://example.org/page'],
        'maxLength': 4000,
        'timeout': 15000
    },
    verify=False
)

data = response.json()
for result in data['results']:
    if result['success']:
        print(f"Title: {result['title']}")
        print(f"URL: {result['url']}")
        print(f"Content: {result['content'][:200]}...")
        print(f"Source: {result['source']}")
    else:
        print(f"Failed: {result['url']} - {result['error']}")`,
                powershell: `# Bearer Token Authentication
$headers = @{
    "Authorization" = "Bearer your_bearer_token"
    "Content-Type" = "application/json"
}

# OR API Key + Secret Authentication
$headers = @{
    "X-API-Key" = "your_api_key"
    "X-API-Secret" = "your_api_secret"
    "Content-Type" = "application/json"
}

$body = @{
    urls = @("https://example.com/article", "https://example.org/page")
    maxLength = 4000
    timeout = 15000
} | ConvertTo-Json

$response = Invoke-RestMethod -Uri "${baseUrl}/api/url/fetch" -Method Post -Headers $headers -Body $body
foreach ($result in $response.results) {
    if ($result.success) {
        Write-Output "Title: $($result.title)"
        Write-Output "Content: $($result.content.Substring(0, [Math]::Min(200, $result.content.Length)))..."
    } else {
        Write-Output "Failed: $($result.url) - $($result.error)"
    }
}`,
                javascript: `// Bearer Token Authentication
fetch('${baseUrl}/api/url/fetch', {
  method: 'POST',
  headers: {
    'Authorization': 'Bearer your_bearer_token',
    'Content-Type': 'application/json'
  },
  body: JSON.stringify({
    urls: ['https://example.com/article', 'https://example.org/page'],
    maxLength: 4000,
    timeout: 15000
  })
})
.then(res => res.json())
.then(data => {
  data.results.forEach(result => {
    if (result.success) {
      console.log(\`Title: \${result.title}\`);
      console.log(\`Content: \${result.content.slice(0, 200)}...\`);
      console.log(\`Source: \${result.source}\`);
    } else {
      console.log(\`Failed: \${result.url} - \${result.error}\`);
    }
  });
})
.catch(err => console.error(err));

// OR API Key + Secret Authentication
fetch('${baseUrl}/api/url/fetch', {
  method: 'POST',
  headers: {
    'X-API-Key': 'your_api_key',
    'X-API-Secret': 'your_api_secret',
    'Content-Type': 'application/json'
  },
  body: JSON.stringify({
    urls: ['https://example.com/article', 'https://example.org/page'],
    maxLength: 4000,
    timeout: 15000
  })
})
.then(res => res.json())
.then(data => {
  data.results.forEach(result => {
    if (result.success) {
      console.log(\`Title: \${result.title}\`);
      console.log(\`Content: \${result.content.slice(0, 200)}...\`);
      console.log(\`Source: \${result.source}\`);
    } else {
      console.log(\`Failed: \${result.url} - \${result.error}\`);
    }
  });
})
.catch(err => console.error(err));`
            },
            // ============================================================================
            // PLAYWRIGHT WEB SCRAPING
            // ============================================================================
            '/api/playwright/fetch': {
                curl: `# Bearer Token Authentication
curl -k -X POST ${baseUrl}/api/playwright/fetch \\
  -H "Authorization: Bearer your_bearer_token" \\
  -H "Content-Type: application/json" \\
  -d '{
    "url": "https://example.com",
    "waitForJS": true,
    "maxLength": 8000,
    "includeLinks": true
  }'

# OR API Key + Secret Authentication
curl -k -X POST ${baseUrl}/api/playwright/fetch \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret" \\
  -H "Content-Type: application/json" \\
  -d '{
    "url": "https://example.com",
    "waitForJS": true,
    "maxLength": 8000
  }'`,
                python: `import requests

# Bearer Token Authentication
response = requests.post(
    '${baseUrl}/api/playwright/fetch',
    headers={
        'Authorization': 'Bearer your_bearer_token',
        'Content-Type': 'application/json'
    },
    json={
        'url': 'https://example.com',
        'waitForJS': True,
        'maxLength': 8000,
        'includeLinks': True
    },
    verify=False
)

# OR API Key + Secret Authentication
response = requests.post(
    '${baseUrl}/api/playwright/fetch',
    headers={
        'X-API-Key': 'your_api_key',
        'X-API-Secret': 'your_api_secret',
        'Content-Type': 'application/json'
    },
    json={
        'url': 'https://example.com',
        'waitForJS': True,
        'maxLength': 8000
    },
    verify=False
)

result = response.json()
print(f"Title: {result['title']}")
print(f"Content: {result['content'][:500]}...")`,
                powershell: `# Bearer Token Authentication
$headers = @{
    "Authorization" = "Bearer your_bearer_token"
    "Content-Type" = "application/json"
}

# OR API Key + Secret Authentication
$headers = @{
    "X-API-Key" = "your_api_key"
    "X-API-Secret" = "your_api_secret"
    "Content-Type" = "application/json"
}

$body = @{
    url = "https://example.com"
    waitForJS = $true
    maxLength = 8000
} | ConvertTo-Json

$response = Invoke-RestMethod -Uri "${baseUrl}/api/playwright/fetch" -Method Post -Headers $headers -Body $body
Write-Output "Title: $($response.title)"
Write-Output "Content: $($response.content.Substring(0, [Math]::Min(500, $response.content.Length)))..."`,
                javascript: `// Bearer Token Authentication
fetch('${baseUrl}/api/playwright/fetch', {
  method: 'POST',
  headers: {
    'Authorization': 'Bearer your_bearer_token',
    'Content-Type': 'application/json'
  },
  body: JSON.stringify({
    url: 'https://example.com',
    waitForJS: true,
    maxLength: 8000,
    includeLinks: true
  })
})
.then(res => res.json())
.then(data => {
  console.log('Title:', data.title);
  console.log('Content:', data.content?.substring(0, 500));
})
.catch(err => console.error(err));

// OR API Key + Secret Authentication
fetch('${baseUrl}/api/playwright/fetch', {
  method: 'POST',
  headers: {
    'X-API-Key': 'your_api_key',
    'X-API-Secret': 'your_api_secret',
    'Content-Type': 'application/json'
  },
  body: JSON.stringify({
    url: 'https://example.com',
    waitForJS: true,
    maxLength: 8000
  })
})
.then(res => res.json())
.then(data => {
  console.log('Title:', data.title);
  console.log('Content:', data.content?.substring(0, 500));
})
.catch(err => console.error(err));`
            },
            '/api/playwright/interact': {
                curl: `# Bearer Token Authentication
curl -k -X POST ${baseUrl}/api/playwright/interact \\
  -H "Authorization: Bearer your_bearer_token" \\
  -H "Content-Type: application/json" \\
  -d '{
    "url": "https://example.com/login",
    "actions": [
      {"type": "type", "selector": "#username", "text": "user"},
      {"type": "click", "selector": "#submit"}
    ],
    "maxLength": 8000
  }'

# OR API Key + Secret Authentication
curl -k -X POST ${baseUrl}/api/playwright/interact \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret" \\
  -H "Content-Type: application/json" \\
  -d '{
    "url": "https://example.com/login",
    "actions": [
      {"type": "type", "selector": "#username", "text": "user"},
      {"type": "click", "selector": "#submit"}
    ]
  }'`,
                python: `import requests

# Bearer Token Authentication
response = requests.post(
    '${baseUrl}/api/playwright/interact',
    headers={
        'Authorization': 'Bearer your_bearer_token',
        'Content-Type': 'application/json'
    },
    json={
        'url': 'https://example.com/login',
        'actions': [
            {'type': 'type', 'selector': '#username', 'text': 'user'},
            {'type': 'click', 'selector': '#submit'}
        ],
        'maxLength': 8000
    },
    verify=False
)

# OR API Key + Secret Authentication
response = requests.post(
    '${baseUrl}/api/playwright/interact',
    headers={
        'X-API-Key': 'your_api_key',
        'X-API-Secret': 'your_api_secret',
        'Content-Type': 'application/json'
    },
    json={
        'url': 'https://example.com/login',
        'actions': [
            {'type': 'type', 'selector': '#username', 'text': 'user'},
            {'type': 'click', 'selector': '#submit'}
        ]
    },
    verify=False
)

result = response.json()
print(f"Final URL: {result['finalUrl']}")
print(f"Content after interaction: {result['content'][:500]}...")`,
                powershell: `# Bearer Token Authentication
$headers = @{
    "Authorization" = "Bearer your_bearer_token"
    "Content-Type" = "application/json"
}

# OR API Key + Secret Authentication
$headers = @{
    "X-API-Key" = "your_api_key"
    "X-API-Secret" = "your_api_secret"
    "Content-Type" = "application/json"
}

$body = @{
    url = "https://example.com/login"
    actions = @(
        @{type = "type"; selector = "#username"; text = "user"},
        @{type = "click"; selector = "#submit"}
    )
} | ConvertTo-Json -Depth 3

$response = Invoke-RestMethod -Uri "${baseUrl}/api/playwright/interact" -Method Post -Headers $headers -Body $body
Write-Output "Final URL: $($response.finalUrl)"`,
                javascript: `// Bearer Token Authentication
fetch('${baseUrl}/api/playwright/interact', {
  method: 'POST',
  headers: {
    'Authorization': 'Bearer your_bearer_token',
    'Content-Type': 'application/json'
  },
  body: JSON.stringify({
    url: 'https://example.com/login',
    actions: [
      {type: 'type', selector: '#username', text: 'user'},
      {type: 'click', selector: '#submit'}
    ],
    maxLength: 8000
  })
})
.then(res => res.json())
.then(data => console.log('Final URL:', data.finalUrl))
.catch(err => console.error(err));

// OR API Key + Secret Authentication
fetch('${baseUrl}/api/playwright/interact', {
  method: 'POST',
  headers: {
    'X-API-Key': 'your_api_key',
    'X-API-Secret': 'your_api_secret',
    'Content-Type': 'application/json'
  },
  body: JSON.stringify({
    url: 'https://example.com/login',
    actions: [
      {type: 'type', selector: '#username', text: 'user'},
      {type: 'click', selector: '#submit'}
    ]
  })
})
.then(res => res.json())
.then(data => console.log('Final URL:', data.finalUrl))
.catch(err => console.error(err));`
            },
            // ============================================================================
            // SYSTEM ENDPOINTS
            // ============================================================================
            '/api/system/resources': {
                curl: `# Bearer Token Authentication
curl -k -X GET ${baseUrl}/api/system/resources \\
  -H "Authorization: Bearer your_bearer_token"

# OR API Key + Secret Authentication
curl -k -X GET ${baseUrl}/api/system/resources \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret"`,
                python: `import requests

# Bearer Token Authentication
response = requests.get(
    '${baseUrl}/api/system/resources',
    headers={'Authorization': 'Bearer your_bearer_token'},
    verify=False
)

# OR API Key + Secret Authentication
response = requests.get(
    '${baseUrl}/api/system/resources',
    headers={
        'X-API-Key': 'your_api_key',
        'X-API-Secret': 'your_api_secret'
    },
    verify=False
)

resources = response.json()
print(f"CPU: {resources['cpu']['model']} ({resources['cpu']['cores']} cores)")
print(f"RAM: {resources['memory']['total'] / 1024**3:.1f} GB")`,
                powershell: `# Bearer Token Authentication
$headers = @{ "Authorization" = "Bearer your_bearer_token" }

# OR API Key + Secret Authentication
$headers = @{
    "X-API-Key" = "your_api_key"
    "X-API-Secret" = "your_api_secret"
}

$response = Invoke-RestMethod -Uri "${baseUrl}/api/system/resources" -Headers $headers
Write-Output "CPU: $($response.cpu.model) ($($response.cpu.cores) cores)"
Write-Output "RAM: $([math]::Round($response.memory.total / 1GB, 1)) GB"`,
                javascript: `// Bearer Token Authentication
fetch('${baseUrl}/api/system/resources', {
  headers: { 'Authorization': 'Bearer your_bearer_token' }
})
.then(res => res.json())
.then(data => {
  console.log(\`CPU: \${data.cpu.model} (\${data.cpu.cores} cores)\`);
  console.log(\`RAM: \${(data.memory.total / 1024**3).toFixed(1)} GB\`);
})
.catch(err => console.error(err));

// OR API Key + Secret Authentication
fetch('${baseUrl}/api/system/resources', {
  headers: {
    'X-API-Key': 'your_api_key',
    'X-API-Secret': 'your_api_secret'
  }
})
.then(res => res.json())
.then(data => {
  console.log(\`CPU: \${data.cpu.model} (\${data.cpu.cores} cores)\`);
  console.log(\`RAM: \${(data.memory.total / 1024**3).toFixed(1)} GB\`);
})
.catch(err => console.error(err));`
            },
            // ============================================================================
            // LLAMA.CPP INSTANCES
            // ============================================================================
            '/api/llamacpp/instances': {
                curl: `# List running llama.cpp instances
curl -k -X GET ${baseUrl}/api/llamacpp/instances \\
  -H "Authorization: Bearer your_bearer_token"`,
                python: `import requests

response = requests.get(
    '${baseUrl}/api/llamacpp/instances',
    headers={'Authorization': 'Bearer your_bearer_token'},
    verify=False
)

instances = response.json()
for instance in instances:
    print(f"{instance['name']}: {instance['status']} on port {instance['port']}")`,
                powershell: `# Bearer Token Authentication
$headers = @{
    "Authorization" = "Bearer your_bearer_token"
}

# OR API Key + Secret Authentication
$headers = @{
    "X-API-Key" = "your_api_key"
    "X-API-Secret" = "your_api_secret"
}

$response = Invoke-RestMethod -Uri "${baseUrl}/api/llamacpp/instances" -Headers $headers
$response | ForEach-Object { Write-Output "$($_.name): $($_.status) on port $($_.port)" }`,
                javascript: `fetch('${baseUrl}/api/llamacpp/instances', {
  headers: { 'Authorization': 'Bearer your_bearer_token' }
})
.then(res => res.json())
.then(instances => {
  instances.forEach(i => console.log(\`\${i.name}: \${i.status} on port \${i.port}\`));
})
.catch(err => console.error(err));`
            },
            '/api/llamacpp/instances/:name': {
                curl: `# Stop a llama.cpp instance
curl -k -X DELETE ${baseUrl}/api/llamacpp/instances/Llama-2-7B-GGUF \\
  -H "Authorization: Bearer your_bearer_token"`,
                python: `import requests

response = requests.delete(
    '${baseUrl}/api/llamacpp/instances/Llama-2-7B-GGUF',
    headers={'Authorization': 'Bearer your_bearer_token'},
    verify=False
)

print(response.json()['message'])`,
                powershell: `# Bearer Token Authentication
$headers = @{
    "Authorization" = "Bearer your_bearer_token"
}

# OR API Key + Secret Authentication
$headers = @{
    "X-API-Key" = "your_api_key"
    "X-API-Secret" = "your_api_secret"
}

$response = Invoke-RestMethod -Uri "${baseUrl}/api/llamacpp/instances/Llama-2-7B-GGUF" -Method Delete -Headers $headers
Write-Output $response.message`,
                javascript: `fetch('${baseUrl}/api/llamacpp/instances/Llama-2-7B-GGUF', {
  method: 'DELETE',
  headers: { 'Authorization': 'Bearer your_bearer_token' }
})
.then(res => res.json())
.then(data => console.log(data.message))
.catch(err => console.error(err));`
            },
            // ============================================================================
            // AGENTS
            // ============================================================================
            '/api/agents': {
                curl: `# List all agents
curl -k -X GET ${baseUrl}/api/agents \\
  -H "Authorization: Bearer your_bearer_token"

# Create a new agent
curl -k -X POST ${baseUrl}/api/agents \\
  -H "Authorization: Bearer your_bearer_token" \\
  -H "Content-Type: application/json" \\
  -d '{
    "name": "Code Assistant",
    "description": "Helps with coding tasks",
    "skills": ["create_file", "read_file", "update_file"],
    "systemPrompt": "You are a helpful coding assistant."
  }'`,
                python: `import requests

# List agents
response = requests.get(
    '${baseUrl}/api/agents',
    headers={'Authorization': 'Bearer your_bearer_token'},
    verify=False
)
agents = response.json()
for agent in agents:
    print(f"- {agent['name']}: {agent['description']}")

# Create agent
response = requests.post(
    '${baseUrl}/api/agents',
    headers={
        'Authorization': 'Bearer your_bearer_token',
        'Content-Type': 'application/json'
    },
    json={
        'name': 'Code Assistant',
        'description': 'Helps with coding tasks',
        'skills': ['create_file', 'read_file', 'update_file'],
        'systemPrompt': 'You are a helpful coding assistant.'
    },
    verify=False
)
print(f"Created agent: {response.json()['name']}")`,
                powershell: `$headers = @{
    "Authorization" = "Bearer your_bearer_token"
    "Content-Type" = "application/json"
}

# List agents
$agents = Invoke-RestMethod -Uri "${baseUrl}/api/agents" -Headers $headers
$agents | ForEach-Object { Write-Output "- $($_.name): $($_.description)" }

# Create agent
$body = @{
    name = "Code Assistant"
    description = "Helps with coding tasks"
    skills = @("create_file", "read_file", "update_file")
    systemPrompt = "You are a helpful coding assistant."
} | ConvertTo-Json

$response = Invoke-RestMethod -Uri "${baseUrl}/api/agents" -Method Post -Headers $headers -Body $body
Write-Output "Created agent: $($response.name)"`,
                javascript: `// List agents
fetch('${baseUrl}/api/agents', {
  headers: { 'Authorization': 'Bearer your_bearer_token' }
})
.then(res => res.json())
.then(agents => agents.forEach(a => console.log(\`- \${a.name}: \${a.description}\`)));

// Create agent
fetch('${baseUrl}/api/agents', {
  method: 'POST',
  headers: {
    'Authorization': 'Bearer your_bearer_token',
    'Content-Type': 'application/json'
  },
  body: JSON.stringify({
    name: 'Code Assistant',
    description: 'Helps with coding tasks',
    skills: ['create_file', 'read_file', 'update_file'],
    systemPrompt: 'You are a helpful coding assistant.'
  })
})
.then(res => res.json())
.then(agent => console.log('Created agent:', agent.name));`
            },
            // ============================================================================
            // SKILLS
            // ============================================================================
            '/api/skills': {
                curl: `# List all available skills
curl -k -X GET ${baseUrl}/api/skills \\
  -H "Authorization: Bearer your_bearer_token"

# Execute a skill
curl -k -X POST ${baseUrl}/api/skills/read_file/execute \\
  -H "Authorization: Bearer your_bearer_token" \\
  -H "Content-Type: application/json" \\
  -d '{
    "filePath": "/path/to/file.txt"
  }'`,
                python: `import requests

# List skills
response = requests.get(
    '${baseUrl}/api/skills',
    headers={'Authorization': 'Bearer your_bearer_token'},
    verify=False
)
skills = response.json()
print(f"Available skills: {len(skills)}")
for skill in skills[:10]:  # First 10
    print(f"  - {skill['name']}: {skill['description']}")

# Execute a skill
response = requests.post(
    '${baseUrl}/api/skills/read_file/execute',
    headers={
        'Authorization': 'Bearer your_bearer_token',
        'Content-Type': 'application/json'
    },
    json={
        'filePath': '/path/to/file.txt'
    },
    verify=False
)
print(response.json())`,
                powershell: `$headers = @{
    "Authorization" = "Bearer your_bearer_token"
    "Content-Type" = "application/json"
}

# List skills
$skills = Invoke-RestMethod -Uri "${baseUrl}/api/skills" -Headers $headers
Write-Output "Available skills: $($skills.Count)"
$skills | Select-Object -First 10 | ForEach-Object { Write-Output "  - $($_.name): $($_.description)" }

# Execute skill
$body = @{ filePath = "/path/to/file.txt" } | ConvertTo-Json
$response = Invoke-RestMethod -Uri "${baseUrl}/api/skills/read_file/execute" -Method Post -Headers $headers -Body $body
Write-Output $response`,
                javascript: `// List skills
fetch('${baseUrl}/api/skills', {
  headers: { 'Authorization': 'Bearer your_bearer_token' }
})
.then(res => res.json())
.then(skills => {
  console.log(\`Available skills: \${skills.length}\`);
  skills.slice(0, 10).forEach(s => console.log(\`  - \${s.name}: \${s.description}\`));
});

// Execute skill
fetch('${baseUrl}/api/skills/read_file/execute', {
  method: 'POST',
  headers: {
    'Authorization': 'Bearer your_bearer_token',
    'Content-Type': 'application/json'
  },
  body: JSON.stringify({ filePath: '/path/to/file.txt' })
})
.then(res => res.json())
.then(result => console.log('Skill result:', result));`
            },
            // ============================================================================
            // TASKS
            // ============================================================================
            // ============================================================================
            // FILE OPERATIONS (Agent API)
            // ============================================================================
            // ============================================================================
            // API KEYS
            // ============================================================================
            '/api/api-keys': {
                curl: `# Admin only: an API key + secret whose key has the admin permission
# (or an admin browser session). Bearer tokens are not accepted here.

# List all API keys (includes secrets)
curl -k -X GET ${baseUrl}/api/api-keys \\
  -H "X-API-Key: your_admin_api_key" \\
  -H "X-API-Secret: your_admin_api_secret"

# Create a new API key
curl -k -X POST ${baseUrl}/api/api-keys \\
  -H "X-API-Key: your_admin_api_key" \\
  -H "X-API-Secret: your_admin_api_secret" \\
  -H "Content-Type: application/json" \\
  -d '{
    "name": "Production API Key",
    "permissions": ["query", "models"],
    "rateLimitRequests": 60,
    "rateLimitTokens": 100000,
    "bearerOnly": false
  }'`,
                python: `import requests

# List API keys
response = requests.get(
    '${baseUrl}/api/api-keys',
    headers={'X-API-Key': 'your_admin_api_key', 'X-API-Secret': 'your_admin_api_secret'},
    verify=False
)
keys = response.json()
for key in keys:
    print(f"- {key['name']}: {key['permissions']}")

# Create API key
response = requests.post(
    '${baseUrl}/api/api-keys',
    headers={
        'X-API-Key': 'your_admin_api_key',
        'X-API-Secret': 'your_admin_api_secret',
        'Content-Type': 'application/json'
    },
    json={
        'name': 'Production API Key',
        'permissions': ['query', 'models'],
        'rateLimitRequests': 60,     # requests per minute
        'rateLimitTokens': 100000,   # tokens per day
        'bearerOnly': False          # True = Bearer key (omp), no secret
    },
    verify=False
)
key_data = response.json()
print(f"API Key: {key_data['key']}")
print(f"Secret: {key_data['secret']}")
print("For a bearerOnly key the secret is null: use the key as the Bearer token")`,
                powershell: `$headers = @{
    "X-API-Key" = "your_admin_api_key"
    "X-API-Secret" = "your_admin_api_secret"
    "Content-Type" = "application/json"
}

# List keys
$keys = Invoke-RestMethod -Uri "${baseUrl}/api/api-keys" -Headers $headers
$keys | ForEach-Object { Write-Output "- $($_.name): $($_.permissions -join ', ')" }

# Create key
$body = @{
    name = "Production API Key"
    permissions = @("query", "models")
    rateLimitRequests = 60
    rateLimitTokens = 100000
    bearerOnly = $false
} | ConvertTo-Json -Depth 3

$response = Invoke-RestMethod -Uri "${baseUrl}/api/api-keys" -Method Post -Headers $headers -Body $body
Write-Output "API Key: $($response.key)"
Write-Output "Secret: $($response.secret)"`,
                javascript: `// List API keys
fetch('${baseUrl}/api/api-keys', {
  headers: { 'X-API-Key': 'your_admin_api_key', 'X-API-Secret': 'your_admin_api_secret' }
})
.then(res => res.json())
.then(keys => keys.forEach(k => console.log(\`- \${k.name}: \${k.permissions.join(', ')}\`)));

// Create API key
fetch('${baseUrl}/api/api-keys', {
  method: 'POST',
  headers: {
    'X-API-Key': 'your_admin_api_key',
    'X-API-Secret': 'your_admin_api_secret',
    'Content-Type': 'application/json'
  },
  body: JSON.stringify({
    name: 'Production API Key',
    permissions: ['query', 'models'],
    rateLimitRequests: 60,   // requests per minute
    rateLimitTokens: 100000, // tokens per day
    bearerOnly: false        // true = Bearer key (omp), no secret
  })
})
.then(res => res.json())
.then(data => {
  console.log('API Key:', data.key);
  console.log('Secret:', data.secret);
  console.log('For a bearerOnly key the secret is null: use the key as the Bearer token');
});`
            },
            // ============================================================================
            // HUGGINGFACE SEARCH
            // ============================================================================
            // ============================================================================
            // APPS MANAGEMENT
            // ============================================================================
            '/api/apps': {
                curl: `# List all apps and their status
curl -k -X GET ${baseUrl}/api/apps \\
  -H "Authorization: Bearer your_bearer_token"`,
                python: `import requests

# List apps
response = requests.get(
    '${baseUrl}/api/apps',
    headers={'Authorization': 'Bearer your_bearer_token'},
    verify=False
)
apps = response.json()
for app in apps:
    print(f"- {app['name']}: {app.get('status', {}).get('status', 'unknown')}")`,
                powershell: `# Bearer Token Authentication
$headers = @{
    "Authorization" = "Bearer your_bearer_token"
}

# OR API Key + Secret Authentication
$headers = @{
    "X-API-Key" = "your_api_key"
    "X-API-Secret" = "your_api_secret"
}

# List apps
$apps = Invoke-RestMethod -Uri "${baseUrl}/api/apps" -Headers $headers
$apps | ForEach-Object { Write-Output "- $($_.name): $($_.status.status)" }`,
                javascript: `// List apps
fetch('${baseUrl}/api/apps', {
  headers: { 'Authorization': 'Bearer your_bearer_token' }
})
.then(res => res.json())
.then(apps => apps.forEach(a => console.log(\`- \${a.name}: \${a.status?.status || 'unknown'}\`)));`
            },
            // ============================================================================
            // CHAT UPLOAD
            // ============================================================================
            '/api/chat/upload': {
                curl: `# Upload a file for chat (images, PDFs, spreadsheets, text, archives).
# Send the RAW bytes (not multipart) with the name in X-Upload-Filename
# (URI-encoded). Size limit = the admin "upload size" setting (413 above it).
# Requires the \`query\` permission.
curl -k -X POST ${baseUrl}/api/chat/upload \\
  -H "Authorization: Bearer your_bearer_token" \\
  -H "Content-Type: application/octet-stream" \\
  -H "X-Upload-Filename: document.pdf" \\
  -H "X-Upload-Mime: application/pdf" \\
  --data-binary @/path/to/document.pdf

# OR API Key + Secret Authentication
curl -k -X POST ${baseUrl}/api/chat/upload \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret" \\
  -H "Content-Type: application/octet-stream" \\
  -H "X-Upload-Filename: document.pdf" \\
  -H "X-Upload-Mime: application/pdf" \\
  --data-binary @/path/to/document.pdf

# Response (text file): { "type": "text", "filename": "note.txt", "attachmentId": "…",
#   "content": "…", "size": 17, "estimatedTokens": 4, "requiresChunking": false, … }`,
                python: `import requests
from urllib.parse import quote

path = '/path/to/document.pdf'

# Bearer Token Authentication
with open(path, 'rb') as f:
    response = requests.post(
        '${baseUrl}/api/chat/upload',
        headers={
            'Authorization': 'Bearer your_bearer_token',
            'Content-Type': 'application/octet-stream',
            'X-Upload-Filename': quote('document.pdf'),
            'X-Upload-Mime': 'application/pdf'
        },
        data=f,  # streamed as raw bytes
        verify=False
    )

# OR API Key + Secret Authentication
with open(path, 'rb') as f:
    response = requests.post(
        '${baseUrl}/api/chat/upload',
        headers={
            'X-API-Key': 'your_api_key',
            'X-API-Secret': 'your_api_secret',
            'Content-Type': 'application/octet-stream',
            'X-Upload-Filename': quote('document.pdf'),
            'X-Upload-Mime': 'application/pdf'
        },
        data=f,
        verify=False
    )

result = response.json()
print(f"Uploaded: {result['filename']}, Type: {result['type']}")
# The attachmentId fetches the stored bytes / metadata later via
# GET /api/attachments/:id and /api/attachments/:id/meta.
if result.get('attachmentId'):
    print(f"attachmentId: {result['attachmentId']}")`,
                powershell: `# Bearer Token Authentication
$headers = @{
    "Authorization" = "Bearer your_bearer_token"
}

# OR API Key + Secret Authentication
$headers = @{
    "X-API-Key" = "your_api_key"
    "X-API-Secret" = "your_api_secret"
}

$filePath = "C:\\path\\to\\document.pdf"
$headers["X-Upload-Filename"] = [uri]::EscapeDataString([System.IO.Path]::GetFileName($filePath))
$headers["X-Upload-Mime"] = "application/pdf"

# -InFile sends the raw bytes unchanged
$response = Invoke-RestMethod -Uri "${baseUrl}/api/chat/upload" -Method Post -Headers $headers -ContentType "application/octet-stream" -InFile $filePath
Write-Output "Uploaded: $($response.filename) ($($response.type))"
if ($response.attachmentId) { Write-Output "attachmentId: $($response.attachmentId)" }`,
                javascript: `// Bearer Token Authentication (browser: file from an <input type="file">)
const file = fileInput.files[0];

fetch('${baseUrl}/api/chat/upload', {
  method: 'POST',
  headers: {
    'Authorization': 'Bearer your_bearer_token',
    'Content-Type': 'application/octet-stream',
    'X-Upload-Filename': encodeURIComponent(file.name),
    'X-Upload-Mime': file.type || 'application/octet-stream'
  },
  body: file  // raw bytes, not FormData
})
.then(res => res.json())
.then(data => {
  console.log('Uploaded:', data.filename, 'Type:', data.type);
  if (data.attachmentId) console.log('attachmentId:', data.attachmentId);
})
.catch(err => console.error(err));`
            },
            // ============================================================================
            // ATTACHMENT STORE
            // ============================================================================
            // PDFs and structured spreadsheet rows uploaded via /api/chat/upload
            // are kept in a per-user attachment store at
            // /models/.modelserver/attachments/<userId>/<aid>/. The upload response
            // returns an `attachmentId`; these endpoints fetch the bytes (PDF) or
            // structured metadata (xlsx sheets[]) on demand. Owner-scoped — no
            // cross-user access. Wiped when the parent conversation is deleted,
            // plus a 14-day orphan sweep at boot + every 12h.
            '/api/attachments/:id': {
                curl: `# Fetch raw attachment bytes (PDF, etc.) — Content-Type comes from saved metadata.
curl -k -X GET ${baseUrl}/api/attachments/abcd1234567890abcdef1234567890ab \\
  -H "Authorization: Bearer your_bearer_token" \\
  -o downloaded.pdf

# OR API Key + Secret Authentication
curl -k -X GET ${baseUrl}/api/attachments/abcd1234567890abcdef1234567890ab \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret" \\
  -o downloaded.pdf`,
                python: `import requests

attachment_id = "abcd1234567890abcdef1234567890ab"  # 32-hex-char id from /api/chat/upload

# Bearer Token Authentication
response = requests.get(
    f'${baseUrl}/api/attachments/{attachment_id}',
    headers={'Authorization': 'Bearer your_bearer_token'},
    verify=False
)

# OR API Key + Secret Authentication
response = requests.get(
    f'${baseUrl}/api/attachments/{attachment_id}',
    headers={
        'X-API-Key': 'your_api_key',
        'X-API-Secret': 'your_api_secret'
    },
    verify=False
)

if response.ok:
    with open('downloaded.pdf', 'wb') as f:
        f.write(response.content)
    print(f"Saved {len(response.content)} bytes")
else:
    print(f"Error: {response.status_code} {response.text}")`,
                powershell: `# Bearer Token Authentication
$headers = @{
    "Authorization" = "Bearer your_bearer_token"
}

# OR API Key + Secret Authentication
$headers = @{
    "X-API-Key" = "your_api_key"
    "X-API-Secret" = "your_api_secret"
}

$attachmentId = "abcd1234567890abcdef1234567890ab"
Invoke-WebRequest -Uri "${baseUrl}/api/attachments/$attachmentId" -Headers $headers -OutFile "downloaded.pdf"
Write-Output "Saved downloaded.pdf"`,
                javascript: `// Bearer Token Authentication
const attachmentId = 'abcd1234567890abcdef1234567890ab'; // from /api/chat/upload

fetch(\`${baseUrl}/api/attachments/\${attachmentId}\`, {
  headers: { 'Authorization': 'Bearer your_bearer_token' },
})
.then(res => res.blob())
.then(blob => {
  // For inline rendering (e.g. <embed> or pdfjs), turn the blob into an
  // object URL.
  const url = URL.createObjectURL(blob);
  console.log('Object URL:', url, 'Size:', blob.size);
})
.catch(err => console.error(err));

// OR API Key + Secret Authentication
fetch(\`${baseUrl}/api/attachments/\${attachmentId}\`, {
  headers: {
    'X-API-Key': 'your_api_key',
    'X-API-Secret': 'your_api_secret'
  },
})
.then(res => res.blob())
.then(blob => console.log('size:', blob.size))
.catch(err => console.error(err));`
            },
            '/api/attachments/:id/meta': {
                curl: `# Fetch attachment metadata (filename, mimeType, byteSize, etc.).
# For spreadsheet uploads this also includes structured sheets[] data:
#   { name, rowCount, truncated, rows: [[...], ...] }
curl -k -X GET ${baseUrl}/api/attachments/abcd1234567890abcdef1234567890ab/meta \\
  -H "Authorization: Bearer your_bearer_token"

# OR API Key + Secret Authentication
curl -k -X GET ${baseUrl}/api/attachments/abcd1234567890abcdef1234567890ab/meta \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret"`,
                python: `import requests

attachment_id = "abcd1234567890abcdef1234567890ab"

# Bearer Token Authentication
response = requests.get(
    f'${baseUrl}/api/attachments/{attachment_id}/meta',
    headers={'Authorization': 'Bearer your_bearer_token'},
    verify=False
)

# OR API Key + Secret Authentication
response = requests.get(
    f'${baseUrl}/api/attachments/{attachment_id}/meta',
    headers={
        'X-API-Key': 'your_api_key',
        'X-API-Secret': 'your_api_secret'
    },
    verify=False
)

meta = response.json()
print(f"Filename: {meta.get('filename')}")
print(f"Type: {meta.get('type')} ({meta.get('mimeType')})")
print(f"Size: {meta.get('byteSize')} bytes")
# Spreadsheet uploads include the parsed rows
if meta.get('sheets'):
    for s in meta['sheets']:
        print(f"  Sheet '{s['name']}': {s['rowCount']} rows")`,
                powershell: `# Bearer Token Authentication
$headers = @{
    "Authorization" = "Bearer your_bearer_token"
}

# OR API Key + Secret Authentication
$headers = @{
    "X-API-Key" = "your_api_key"
    "X-API-Secret" = "your_api_secret"
}

$attachmentId = "abcd1234567890abcdef1234567890ab"
$meta = Invoke-RestMethod -Uri "${baseUrl}/api/attachments/$attachmentId/meta" -Headers $headers
Write-Output "Filename: $($meta.filename)"
Write-Output "Size: $($meta.byteSize) bytes"
if ($meta.sheets) { $meta.sheets | ForEach-Object { Write-Output "Sheet '$($_.name)': $($_.rowCount) rows" } }`,
                javascript: `// Bearer Token Authentication
const attachmentId = 'abcd1234567890abcdef1234567890ab';

fetch(\`${baseUrl}/api/attachments/\${attachmentId}/meta\`, {
  headers: { 'Authorization': 'Bearer your_bearer_token' },
})
.then(res => res.json())
.then(meta => {
  console.log('Filename:', meta.filename);
  console.log('Type:', meta.type, '(' + meta.mimeType + ')');
  console.log('Size:', meta.byteSize, 'bytes');
  // Spreadsheet uploads include parsed rows for inline rendering.
  if (meta.sheets) {
    meta.sheets.forEach(s => console.log(\`Sheet '\${s.name}': \${s.rowCount} rows\`));
  }
})
.catch(err => console.error(err));

// OR API Key + Secret Authentication
fetch(\`${baseUrl}/api/attachments/\${attachmentId}/meta\`, {
  headers: {
    'X-API-Key': 'your_api_key',
    'X-API-Secret': 'your_api_secret'
  },
})
.then(res => res.json())
.then(meta => console.log(meta))
.catch(err => console.error(err));`
            },
            // ============================================================================
            // CHAT CONTINUATION
            // ============================================================================
            '/api/chat/continuation/:conversationId': {
                curl: `# Get continuation queue for a conversation (chunked content)
curl -k -X GET ${baseUrl}/api/chat/continuation/conv_abc123 \\
  -H "Authorization: Bearer your_bearer_token"

# OR API Key + Secret Authentication
curl -k -X GET ${baseUrl}/api/chat/continuation/conv_abc123 \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret"`,
                python: `import requests

conversation_id = "conv_abc123"

# Bearer Token Authentication
response = requests.get(
    f'${baseUrl}/api/chat/continuation/{conversation_id}',
    headers={'Authorization': 'Bearer your_bearer_token'},
    verify=False
)

# OR API Key + Secret Authentication
response = requests.get(
    f'${baseUrl}/api/chat/continuation/{conversation_id}',
    headers={
        'X-API-Key': 'your_api_key',
        'X-API-Secret': 'your_api_secret'
    },
    verify=False
)

result = response.json()
if result.get('hasMore'):
    print(f"Remaining: {result['remainingTokens']} tokens")
    print(f"Chunk {result['processedChunks']}/{result['totalChunks']}")`,
                powershell: `# Bearer Token Authentication
$headers = @{
    "Authorization" = "Bearer your_bearer_token"
}

# OR API Key + Secret Authentication
$headers = @{
    "X-API-Key" = "your_api_key"
    "X-API-Secret" = "your_api_secret"
}

$conversationId = "conv_abc123"

$response = Invoke-RestMethod -Uri "${baseUrl}/api/chat/continuation/$conversationId" -Headers $headers
if ($response.hasMore) {
    Write-Output "Remaining: $($response.remainingTokens) tokens"
    Write-Output "Chunk $($response.processedChunks)/$($response.totalChunks)"
}`,
                javascript: `const conversationId = 'conv_abc123';

// Bearer Token Authentication
fetch(\`${baseUrl}/api/chat/continuation/\${conversationId}\`, {
  headers: { 'Authorization': 'Bearer your_bearer_token' }
})
.then(res => res.json())
.then(data => {
  if (data.hasMore) {
    console.log('Remaining:', data.remainingTokens, 'tokens');
    console.log(\`Chunk \${data.processedChunks}/\${data.totalChunks}\`);
  }
})
.catch(err => console.error(err));`
            },
            // ============================================================================
            // AUTH - LOGOUT
            // ============================================================================
            // ============================================================================
            // AUTH - GET CURRENT USER
            // ============================================================================
            '/api/auth/me': {
                curl: `# Who am I? With an API key this returns { apiKey: { id, name, permissions,
# rateLimitRequests, rateLimitTokens, allowedSkills, active, stats } };
# \`user\` is only present for a signed-in browser session.
curl -k -X GET ${baseUrl}/api/auth/me \\
  -H "Authorization: Bearer your_bearer_token"

# OR API Key + Secret Authentication
curl -k -X GET ${baseUrl}/api/auth/me \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret"`,
                python: `import requests

# Bearer Token Authentication
response = requests.get(
    '${baseUrl}/api/auth/me',
    headers={'Authorization': 'Bearer your_bearer_token'},
    verify=False
)

# OR API Key + Secret Authentication
response = requests.get(
    '${baseUrl}/api/auth/me',
    headers={
        'X-API-Key': 'your_api_key',
        'X-API-Secret': 'your_api_secret'
    },
    verify=False
)

key = response.json().get('apiKey') or {}
print(f"Key: {key.get('name')}, Permissions: {key.get('permissions')}, Requests: {key.get('stats', {}).get('requestCount')}")`,
                powershell: `# Bearer Token Authentication
$headers = @{
    "Authorization" = "Bearer your_bearer_token"
}

# OR API Key + Secret Authentication
$headers = @{
    "X-API-Key" = "your_api_key"
    "X-API-Secret" = "your_api_secret"
}

$response = Invoke-RestMethod -Uri "${baseUrl}/api/auth/me" -Headers $headers
Write-Output "Key: $($response.apiKey.name), Permissions: $($response.apiKey.permissions -join ', ')"`,
                javascript: `// Bearer Token Authentication
fetch('${baseUrl}/api/auth/me', {
  headers: { 'Authorization': 'Bearer your_bearer_token' }
})
.then(res => res.json())
.then(data => console.log('Key:', data.apiKey?.name, 'Permissions:', data.apiKey?.permissions))
.catch(err => console.error(err));

// OR API Key + Secret Authentication
fetch('${baseUrl}/api/auth/me', {
  headers: {
    'X-API-Key': 'your_api_key',
    'X-API-Secret': 'your_api_secret'
  }
})
.then(res => res.json())
.then(data => console.log('Key:', data.apiKey))
.catch(err => console.error(err));`
            },
            // ============================================================================
            // MODEL CONFIGS
            // ============================================================================
            // ============================================================================
            // HUGGINGFACE FILES
            // ============================================================================
            // ============================================================================
            // DOWNLOADS
            // ============================================================================
            '/api/downloads': {
                curl: `# List active downloads
curl -k -X GET ${baseUrl}/api/downloads \\
  -H "Authorization: Bearer your_bearer_token"

# OR API Key + Secret Authentication
curl -k -X GET ${baseUrl}/api/downloads \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret"`,
                python: `import requests

# Bearer Token Authentication
response = requests.get(
    '${baseUrl}/api/downloads',
    headers={'Authorization': 'Bearer your_bearer_token'},
    verify=False
)

# OR API Key + Secret Authentication
response = requests.get(
    '${baseUrl}/api/downloads',
    headers={
        'X-API-Key': 'your_api_key',
        'X-API-Secret': 'your_api_secret'
    },
    verify=False
)

downloads = response.json()
for d in downloads:
    print(f"- {d['modelName']}: {d['progress']}% ({d['status']})")`,
                powershell: `# Bearer Token Authentication
$headers = @{
    "Authorization" = "Bearer your_bearer_token"
}

# OR API Key + Secret Authentication
$headers = @{
    "X-API-Key" = "your_api_key"
    "X-API-Secret" = "your_api_secret"
}

$downloads = Invoke-RestMethod -Uri "${baseUrl}/api/downloads" -Headers $headers
$downloads | ForEach-Object {
    Write-Output "- $($_.modelName): $($_.progress)% ($($_.status))"
}`,
                javascript: `// Bearer Token Authentication
fetch('${baseUrl}/api/downloads', {
  headers: { 'Authorization': 'Bearer your_bearer_token' }
})
.then(res => res.json())
.then(downloads => downloads.forEach(d =>
  console.log(\`- \${d.modelName}: \${d.progress}% (\${d.status})\`)
))
.catch(err => console.error(err));`
            },
            // ============================================================================
            // SGLANG SLOTS
            // ============================================================================
            // ============================================================================
            // SYSTEM PROMPTS
            // ============================================================================
            '/api/system-prompts': {
                curl: `# List all system prompts
curl -k -X GET ${baseUrl}/api/system-prompts \\
  -H "Authorization: Bearer your_bearer_token"

# OR API Key + Secret Authentication
curl -k -X GET ${baseUrl}/api/system-prompts \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret"`,
                python: `import requests

# Bearer Token Authentication
response = requests.get(
    '${baseUrl}/api/system-prompts',
    headers={'Authorization': 'Bearer your_bearer_token'},
    verify=False
)

# OR API Key + Secret Authentication
response = requests.get(
    '${baseUrl}/api/system-prompts',
    headers={
        'X-API-Key': 'your_api_key',
        'X-API-Secret': 'your_api_secret'
    },
    verify=False
)

prompts = response.json()
for model, prompt in prompts.items():
    print(f"- {model}: {prompt[:50]}...")`,
                powershell: `# Bearer Token Authentication
$headers = @{
    "Authorization" = "Bearer your_bearer_token"
}

# OR API Key + Secret Authentication
$headers = @{
    "X-API-Key" = "your_api_key"
    "X-API-Secret" = "your_api_secret"
}

$prompts = Invoke-RestMethod -Uri "${baseUrl}/api/system-prompts" -Headers $headers
$prompts.PSObject.Properties | ForEach-Object {
    Write-Output "- $($_.Name): $($_.Value.Substring(0, [Math]::Min(50, $_.Value.Length)))..."
}`,
                javascript: `// Bearer Token Authentication
fetch('${baseUrl}/api/system-prompts', {
  headers: { 'Authorization': 'Bearer your_bearer_token' }
})
.then(res => res.json())
.then(prompts => {
  Object.entries(prompts).forEach(([model, prompt]) =>
    console.log(\`- \${model}: \${prompt.substring(0, 50)}...\`)
  );
})
.catch(err => console.error(err));`
            },
            '/api/system-prompts/:modelName': {
                curl: `# Get system prompt for a specific model
curl -k -X GET "${baseUrl}/api/system-prompts/llama-7b" \\
  -H "Authorization: Bearer your_bearer_token"

# OR API Key + Secret Authentication
curl -k -X GET "${baseUrl}/api/system-prompts/llama-7b" \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret"`,
                python: `import requests

model_name = "llama-7b"

# Bearer Token Authentication
response = requests.get(
    f'${baseUrl}/api/system-prompts/{model_name}',
    headers={'Authorization': 'Bearer your_bearer_token'},
    verify=False
)

# OR API Key + Secret Authentication
response = requests.get(
    f'${baseUrl}/api/system-prompts/{model_name}',
    headers={
        'X-API-Key': 'your_api_key',
        'X-API-Secret': 'your_api_secret'
    },
    verify=False
)

result = response.json()
print(f"System Prompt: {result.get('systemPrompt')}")`,
                powershell: `# Bearer Token Authentication
$headers = @{
    "Authorization" = "Bearer your_bearer_token"
}

# OR API Key + Secret Authentication
$headers = @{
    "X-API-Key" = "your_api_key"
    "X-API-Secret" = "your_api_secret"
}

$modelName = "llama-7b"

$result = Invoke-RestMethod -Uri "${baseUrl}/api/system-prompts/$modelName" -Headers $headers
Write-Output "System Prompt: $($result.systemPrompt)"`,
                javascript: `const modelName = 'llama-7b';

// Bearer Token Authentication
fetch(\`${baseUrl}/api/system-prompts/\${modelName}\`, {
  headers: { 'Authorization': 'Bearer your_bearer_token' }
})
.then(res => res.json())
.then(result => console.log('System Prompt:', result.systemPrompt))
.catch(err => console.error(err));`
            },
            '/api/system-prompts/:modelName/update': {
                curl: `# Update system prompt for a model
curl -k -X PUT "${baseUrl}/api/system-prompts/llama-7b" \\
  -H "Authorization: Bearer your_bearer_token" \\
  -H "Content-Type: application/json" \\
  -d '{
    "systemPrompt": "You are a helpful AI assistant. Be concise and accurate."
  }'

# OR API Key + Secret Authentication
curl -k -X PUT "${baseUrl}/api/system-prompts/llama-7b" \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret" \\
  -H "Content-Type: application/json" \\
  -d '{
    "systemPrompt": "You are a helpful AI assistant."
  }'`,
                python: `import requests

model_name = "llama-7b"

# Bearer Token Authentication
response = requests.put(
    f'${baseUrl}/api/system-prompts/{model_name}',
    headers={
        'Authorization': 'Bearer your_bearer_token',
        'Content-Type': 'application/json'
    },
    json={
        'systemPrompt': 'You are a helpful AI assistant. Be concise and accurate.'
    },
    verify=False
)

# OR API Key + Secret Authentication
response = requests.put(
    f'${baseUrl}/api/system-prompts/{model_name}',
    headers={
        'X-API-Key': 'your_api_key',
        'X-API-Secret': 'your_api_secret',
        'Content-Type': 'application/json'
    },
    json={
        'systemPrompt': 'You are a helpful AI assistant.'
    },
    verify=False
)

print("System prompt updated" if response.ok else f"Error: {response.json()}")`,
                powershell: `$headers = @{
    "Authorization" = "Bearer your_bearer_token"
    "Content-Type" = "application/json"
}
$modelName = "llama-7b"

$body = @{
    systemPrompt = "You are a helpful AI assistant. Be concise and accurate."
} | ConvertTo-Json

$response = Invoke-RestMethod -Uri "${baseUrl}/api/system-prompts/$modelName" -Method Put -Headers $headers -Body $body
Write-Output "System prompt updated"`,
                javascript: `const modelName = 'llama-7b';

// Bearer Token Authentication
fetch(\`${baseUrl}/api/system-prompts/\${modelName}\`, {
  method: 'PUT',
  headers: {
    'Authorization': 'Bearer your_bearer_token',
    'Content-Type': 'application/json'
  },
  body: JSON.stringify({
    systemPrompt: 'You are a helpful AI assistant. Be concise and accurate.'
  })
})
.then(res => res.json())
.then(() => console.log('System prompt updated'))
.catch(err => console.error(err));`
            },
            '/api/system-prompts/:modelName/delete': {
                curl: `# Delete system prompt for a model
curl -k -X DELETE "${baseUrl}/api/system-prompts/llama-7b" \\
  -H "Authorization: Bearer your_bearer_token"

# OR API Key + Secret Authentication
curl -k -X DELETE "${baseUrl}/api/system-prompts/llama-7b" \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret"`,
                python: `import requests

model_name = "llama-7b"

# Bearer Token Authentication
response = requests.delete(
    f'${baseUrl}/api/system-prompts/{model_name}',
    headers={'Authorization': 'Bearer your_bearer_token'},
    verify=False
)

# OR API Key + Secret Authentication
response = requests.delete(
    f'${baseUrl}/api/system-prompts/{model_name}',
    headers={
        'X-API-Key': 'your_api_key',
        'X-API-Secret': 'your_api_secret'
    },
    verify=False
)

print("System prompt deleted" if response.ok else f"Error: {response.json()}")`,
                powershell: `# Bearer Token Authentication
$headers = @{
    "Authorization" = "Bearer your_bearer_token"
}

# OR API Key + Secret Authentication
$headers = @{
    "X-API-Key" = "your_api_key"
    "X-API-Secret" = "your_api_secret"
}

$modelName = "llama-7b"

$response = Invoke-RestMethod -Uri "${baseUrl}/api/system-prompts/$modelName" -Method Delete -Headers $headers
Write-Output "System prompt deleted"`,
                javascript: `const modelName = 'llama-7b';

// Bearer Token Authentication
fetch(\`${baseUrl}/api/system-prompts/\${modelName}\`, {
  method: 'DELETE',
  headers: { 'Authorization': 'Bearer your_bearer_token' }
})
.then(res => res.json())
.then(() => console.log('System prompt deleted'))
.catch(err => console.error(err));`
            },
            // ============================================================================
            // SYSTEM RESET
            // ============================================================================
            // ============================================================================
            // PLAYWRIGHT STATUS
            // ============================================================================
            // ============================================================================
            // CONVERSATIONS
            // ============================================================================
            '/api/conversations': {
                curl: `# List conversations (an API key sees the conversations created with that key)
curl -k -X GET ${baseUrl}/api/conversations \\
  -H "Authorization: Bearer your_bearer_token"

# OR API Key + Secret Authentication
curl -k -X GET ${baseUrl}/api/conversations \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret"`,
                python: `import requests

# Bearer Token Authentication
response = requests.get(
    '${baseUrl}/api/conversations',
    headers={'Authorization': 'Bearer your_bearer_token'},
    verify=False
)

# OR API Key + Secret Authentication
response = requests.get(
    '${baseUrl}/api/conversations',
    headers={
        'X-API-Key': 'your_api_key',
        'X-API-Secret': 'your_api_secret'
    },
    verify=False
)

conversations = response.json()
for conv in conversations:
    print(f"- {conv['id']}: {conv.get('title', 'Untitled')} ({conv.get('messageCount', 0)} messages)")`,
                powershell: `# Bearer Token Authentication
$headers = @{
    "Authorization" = "Bearer your_bearer_token"
}

# OR API Key + Secret Authentication
$headers = @{
    "X-API-Key" = "your_api_key"
    "X-API-Secret" = "your_api_secret"
}

$conversations = Invoke-RestMethod -Uri "${baseUrl}/api/conversations" -Headers $headers
$conversations | ForEach-Object {
    Write-Output "- $($_.id): $($_.title) ($($_.messageCount) messages)"
}`,
                javascript: `// Bearer Token Authentication
fetch('${baseUrl}/api/conversations', {
  headers: { 'Authorization': 'Bearer your_bearer_token' }
})
.then(res => res.json())
.then(convs => convs.forEach(c =>
  console.log(\`- \${c.id}: \${c.title || 'Untitled'} (\${c.messageCount ?? 0} messages)\`)
))
.catch(err => console.error(err));`
            },
            '/api/conversations/:id': {
                curl: `# Get a specific conversation
curl -k -X GET "${baseUrl}/api/conversations/conv_abc123" \\
  -H "Authorization: Bearer your_bearer_token"

# OR API Key + Secret Authentication
curl -k -X GET "${baseUrl}/api/conversations/conv_abc123" \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret"`,
                python: `import requests

conversation_id = "conv_abc123"

# Bearer Token Authentication
response = requests.get(
    f'${baseUrl}/api/conversations/{conversation_id}',
    headers={'Authorization': 'Bearer your_bearer_token'},
    verify=False
)

# OR API Key + Secret Authentication
response = requests.get(
    f'${baseUrl}/api/conversations/{conversation_id}',
    headers={
        'X-API-Key': 'your_api_key',
        'X-API-Secret': 'your_api_secret'
    },
    verify=False
)

conv = response.json()
print(f"Title: {conv.get('title')}")
print(f"Messages: {len(conv.get('messages', []))}")`,
                powershell: `# Bearer Token Authentication
$headers = @{
    "Authorization" = "Bearer your_bearer_token"
}

# OR API Key + Secret Authentication
$headers = @{
    "X-API-Key" = "your_api_key"
    "X-API-Secret" = "your_api_secret"
}

$conversationId = "conv_abc123"

$conv = Invoke-RestMethod -Uri "${baseUrl}/api/conversations/$conversationId" -Headers $headers
Write-Output "Title: $($conv.title)"
Write-Output "Messages: $($conv.messages.Count)"`,
                javascript: `const conversationId = 'conv_abc123';

// Bearer Token Authentication
fetch(\`${baseUrl}/api/conversations/\${conversationId}\`, {
  headers: { 'Authorization': 'Bearer your_bearer_token' }
})
.then(res => res.json())
.then(conv => {
  console.log('Title:', conv.title);
  console.log('Messages:', conv.messages?.length || 0);
})
.catch(err => console.error(err));`
            },
            '/api/conversations/:id/update': {
                curl: `# Update a conversation
curl -k -X PUT "${baseUrl}/api/conversations/conv_abc123" \\
  -H "Authorization: Bearer your_bearer_token" \\
  -H "Content-Type: application/json" \\
  -d '{
    "title": "Updated Title"
  }'

# OR API Key + Secret Authentication
curl -k -X PUT "${baseUrl}/api/conversations/conv_abc123" \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret" \\
  -H "Content-Type: application/json" \\
  -d '{
    "title": "Updated Title"
  }'`,
                python: `import requests

conversation_id = "conv_abc123"

# Bearer Token Authentication
response = requests.put(
    f'${baseUrl}/api/conversations/{conversation_id}',
    headers={
        'Authorization': 'Bearer your_bearer_token',
        'Content-Type': 'application/json'
    },
    json={
        'title': 'Updated Title'
    },
    verify=False
)

# OR API Key + Secret Authentication
response = requests.put(
    f'${baseUrl}/api/conversations/{conversation_id}',
    headers={
        'X-API-Key': 'your_api_key',
        'X-API-Secret': 'your_api_secret',
        'Content-Type': 'application/json'
    },
    json={
        'title': 'Updated Title'
    },
    verify=False
)

print("Conversation updated" if response.ok else f"Error: {response.json()}")`,
                powershell: `$headers = @{
    "Authorization" = "Bearer your_bearer_token"
    "Content-Type" = "application/json"
}
$conversationId = "conv_abc123"

$body = @{ title = "Updated Title" } | ConvertTo-Json

$response = Invoke-RestMethod -Uri "${baseUrl}/api/conversations/$conversationId" -Method Put -Headers $headers -Body $body
Write-Output "Conversation updated"`,
                javascript: `const conversationId = 'conv_abc123';

// Bearer Token Authentication
fetch(\`${baseUrl}/api/conversations/\${conversationId}\`, {
  method: 'PUT',
  headers: {
    'Authorization': 'Bearer your_bearer_token',
    'Content-Type': 'application/json'
  },
  body: JSON.stringify({ title: 'Updated Title' })
})
.then(res => res.json())
.then(() => console.log('Conversation updated'))
.catch(err => console.error(err));`
            },
            '/api/conversations/:id/delete': {
                curl: `# Delete a conversation
curl -k -X DELETE "${baseUrl}/api/conversations/conv_abc123" \\
  -H "Authorization: Bearer your_bearer_token"

# OR API Key + Secret Authentication
curl -k -X DELETE "${baseUrl}/api/conversations/conv_abc123" \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret"`,
                python: `import requests

conversation_id = "conv_abc123"

# Bearer Token Authentication
response = requests.delete(
    f'${baseUrl}/api/conversations/{conversation_id}',
    headers={'Authorization': 'Bearer your_bearer_token'},
    verify=False
)

# OR API Key + Secret Authentication
response = requests.delete(
    f'${baseUrl}/api/conversations/{conversation_id}',
    headers={
        'X-API-Key': 'your_api_key',
        'X-API-Secret': 'your_api_secret'
    },
    verify=False
)

print("Conversation deleted" if response.ok else f"Error: {response.json()}")`,
                powershell: `# Bearer Token Authentication
$headers = @{
    "Authorization" = "Bearer your_bearer_token"
}

# OR API Key + Secret Authentication
$headers = @{
    "X-API-Key" = "your_api_key"
    "X-API-Secret" = "your_api_secret"
}

$conversationId = "conv_abc123"

$response = Invoke-RestMethod -Uri "${baseUrl}/api/conversations/$conversationId" -Method Delete -Headers $headers
Write-Output "Conversation deleted"`,
                javascript: `const conversationId = 'conv_abc123';

// Bearer Token Authentication
fetch(\`${baseUrl}/api/conversations/\${conversationId}\`, {
  method: 'DELETE',
  headers: { 'Authorization': 'Bearer your_bearer_token' }
})
.then(res => res.json())
.then(() => console.log('Conversation deleted'))
.catch(err => console.error(err));`
            },
            // ============================================================================
            // CONVERSATION MEMORIES
            // ============================================================================
            '/api/memories': {
                curl: `# List CORE MEMORY: one living memory per theme of work (research, coding,
# data analysis, documents, media, security, automations, general) with its
# playbook, stats, proven approach, lessons, things to avoid and your own
# guidance. Shared by web chat and omp (same account).
curl -k -X GET "${baseUrl}/api/memories" \\
  -H "Authorization: Bearer your_bearer_token"

# OR API Key + Secret Authentication
curl -k -X GET "${baseUrl}/api/memories" \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret"

# Response:
# { "memories": [
#     { "id": "5f0c…", "theme": "research", "label": "Research", "enabled": true,
#       "notes": "Prefer primary sources.", "playbook": "…", "lessons": [ … ],
#       "avoid": [ … ], "stats": { "runs": 7, "bestCalls": 3, … } } ],
#   "themes": [ { "key": "security", "label": "Security analysis", … }, … ],
#   "accountId": "…", "isAdmin": false }`,
                python: `import requests

# Bearer Token Authentication
response = requests.get(
    f'${baseUrl}/api/memories',
    headers={'Authorization': 'Bearer your_bearer_token'},
    verify=False
)

# OR API Key + Secret Authentication
response = requests.get(
    f'${baseUrl}/api/memories',
    headers={
        'X-API-Key': 'your_api_key',
        'X-API-Secret': 'your_api_secret'
    },
    verify=False
)

data = response.json()
print(f"Core memories: {len(data['memories'])}")
for m in data['memories']:
    runs = (m.get('stats') or {}).get('runs', 0)
    print(f"- {m['label']} ({m['theme']}): {runs} tasks, {len(m.get('lessons', []))} lessons")`,
                powershell: `# Bearer Token Authentication
$headers = @{
    "Authorization" = "Bearer your_bearer_token"
}

# OR API Key + Secret Authentication
$headers = @{
    "X-API-Key" = "your_api_key"
    "X-API-Secret" = "your_api_secret"
}

$data = Invoke-RestMethod -Uri "${baseUrl}/api/memories" -Headers $headers
Write-Output "Core memories: $($data.memories.Count)"
$data.memories | ForEach-Object {
    Write-Output "- $($_.label) ($($_.theme)): $($_.stats.runs) tasks, $($_.lessons.Count) lessons"
}`,
                javascript: `// Bearer Token Authentication
fetch(\`${baseUrl}/api/memories\`, {
  headers: { 'Authorization': 'Bearer your_bearer_token' }
})
.then(res => res.json())
.then(({ memories }) => {
  console.log(\`Core memories: \${memories.length}\`);
  memories.forEach(m => console.log(\`- \${m.label} (\${m.theme}): \${m.stats?.runs || 0} tasks, \${(m.lessons || []).length} lessons\`));
})
.catch(err => console.error(err));`
            },
            '/api/memories/clear': {
                curl: `# Clear ALL core memories (every theme — cannot be undone)
curl -k -X DELETE "${baseUrl}/api/memories" \\
  -H "Authorization: Bearer your_bearer_token"

# OR API Key + Secret Authentication
curl -k -X DELETE "${baseUrl}/api/memories" \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret"

# Response: { "success": true, "removed": 12 }`,
                python: `import requests

# Bearer Token Authentication
response = requests.delete(
    f'${baseUrl}/api/memories',
    headers={'Authorization': 'Bearer your_bearer_token'},
    verify=False
)

# OR API Key + Secret Authentication
response = requests.delete(
    f'${baseUrl}/api/memories',
    headers={
        'X-API-Key': 'your_api_key',
        'X-API-Secret': 'your_api_secret'
    },
    verify=False
)

print("Memories cleared" if response.ok else f"Error: {response.json()}")`,
                powershell: `# Bearer Token Authentication
$headers = @{
    "Authorization" = "Bearer your_bearer_token"
}

# OR API Key + Secret Authentication
$headers = @{
    "X-API-Key" = "your_api_key"
    "X-API-Secret" = "your_api_secret"
}

$response = Invoke-RestMethod -Uri "${baseUrl}/api/memories" -Method Delete -Headers $headers
Write-Output "Memories cleared ($($response.removed) removed)"`,
                javascript: `// Bearer Token Authentication
fetch(\`${baseUrl}/api/memories\`, {
  method: 'DELETE',
  headers: { 'Authorization': 'Bearer your_bearer_token' }
})
.then(res => res.json())
.then(r => console.log('Memories cleared:', r.removed))
.catch(err => console.error(err));`
            },
            '/api/memories/:id': {
                curl: `# Reset one theme's core memory by id
curl -k -X DELETE "${baseUrl}/api/memories/memory_id" \\
  -H "Authorization: Bearer your_bearer_token"

# OR API Key + Secret Authentication
curl -k -X DELETE "${baseUrl}/api/memories/memory_id" \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret"

# Response: { "success": true }
# 404 if memory not found`,
                python: `import requests

memory_id = "memory_id"

# Bearer Token Authentication
response = requests.delete(
    f'${baseUrl}/api/memories/{memory_id}',
    headers={'Authorization': 'Bearer your_bearer_token'},
    verify=False
)

# OR API Key + Secret Authentication
response = requests.delete(
    f'${baseUrl}/api/memories/{memory_id}',
    headers={
        'X-API-Key': 'your_api_key',
        'X-API-Secret': 'your_api_secret'
    },
    verify=False
)

print("Memory deleted" if response.ok else f"Error: {response.json()}")`,
                powershell: `# Bearer Token Authentication
$headers = @{
    "Authorization" = "Bearer your_bearer_token"
}

# OR API Key + Secret Authentication
$headers = @{
    "X-API-Key" = "your_api_key"
    "X-API-Secret" = "your_api_secret"
}

$memoryId = "memory_id"

$response = Invoke-RestMethod -Uri "${baseUrl}/api/memories/$memoryId" -Method Delete -Headers $headers
Write-Output "Memory deleted"`,
                javascript: `const memoryId = 'memory_id';

// Bearer Token Authentication
fetch(\`${baseUrl}/api/memories/\${memoryId}\`, {
  method: 'DELETE',
  headers: { 'Authorization': 'Bearer your_bearer_token' }
})
.then(res => res.json())
.then(() => console.log('Memory deleted'))
.catch(err => console.error(err));`
            },
            '/api/memories/:id/update': {
                curl: `# Edit a theme's core memory. Any of:
#   notes   — your standing guidance for this kind of work (max 1500 chars)
#   enabled — false pauses the theme (nothing recorded or recalled)
#   lesson  — add one lesson by hand
curl -k -X PATCH "${baseUrl}/api/memories/memory_id" \\
  -H "Authorization: Bearer your_bearer_token" \\
  -H "Content-Type: application/json" \\
  -d '{
    "notes": "Cite primary sources and give publication dates.",
    "lesson": "Check the vendor changelog before third-party blogs."
  }'

# OR API Key + Secret Authentication
curl -k -X PATCH "${baseUrl}/api/memories/memory_id" \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret" \\
  -H "Content-Type: application/json" \\
  -d '{ "enabled": false }'

# Response: { "success": true, "memory": { "id": "…", "theme": "research", "notes": "…", … } }`,
                python: `import requests

memory_id = "memory_id"

# Bearer Token Authentication
response = requests.patch(
    f'${baseUrl}/api/memories/{memory_id}',
    headers={
        'Authorization': 'Bearer your_bearer_token',
        'Content-Type': 'application/json'
    },
    json={
        'notes': 'Cite primary sources and give publication dates.',
        'lesson': 'Check the vendor changelog before third-party blogs.'
    },
    verify=False
)

# OR API Key + Secret Authentication
response = requests.patch(
    f'${baseUrl}/api/memories/{memory_id}',
    headers={
        'X-API-Key': 'your_api_key',
        'X-API-Secret': 'your_api_secret',
        'Content-Type': 'application/json'
    },
    json={'enabled': False},
    verify=False
)

print("Updated:", response.json()['memory']['theme'])`,
                powershell: `$headers = @{
    "Authorization" = "Bearer your_bearer_token"
    "Content-Type" = "application/json"
}
$memoryId = "memory_id"

$body = @{
    notes = "Cite primary sources and give publication dates."
    lesson = "Check the vendor changelog before third-party blogs."
} | ConvertTo-Json

$result = Invoke-RestMethod -Uri "${baseUrl}/api/memories/$memoryId" -Method Patch -Headers $headers -Body $body
Write-Output "Updated: $($result.memory.theme)"`,
                javascript: `const memoryId = 'memory_id';

// Bearer Token Authentication
fetch(\`${baseUrl}/api/memories/\${memoryId}\`, {
  method: 'PATCH',
  headers: {
    'Authorization': 'Bearer your_bearer_token',
    'Content-Type': 'application/json'
  },
  body: JSON.stringify({
    notes: 'Cite primary sources and give publication dates.',
    lesson: 'Check the vendor changelog before third-party blogs.'
  })
})
.then(res => res.json())
.then(result => console.log('Updated:', result.memory.theme))
.catch(err => console.error(err));`
            },
            // ============================================================================
            // STREAMING STATUS & CONTROL
            // ============================================================================
            '/api/conversations/:id/streaming': {
                curl: `# Check if a conversation has an active background stream
curl -k -X GET "${baseUrl}/api/conversations/conv_abc123/streaming" \\
  -H "Authorization: Bearer your_bearer_token"

# OR API Key + Secret Authentication
curl -k -X GET "${baseUrl}/api/conversations/conv_abc123/streaming" \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret"

# Response when streaming:
# { "streaming": true, "content": "partial response...", "reasoning": "",
#   "startTime": 1712345678000, "model": "llama-7b", "clientConnected": false }

# Response when not streaming:
# { "streaming": false }`,
                python: `import requests
import time

conversation_id = "conv_abc123"

# Bearer Token Authentication
response = requests.get(
    f'${baseUrl}/api/conversations/{conversation_id}/streaming',
    headers={'Authorization': 'Bearer your_bearer_token'},
    verify=False
)

# OR API Key + Secret Authentication
response = requests.get(
    f'${baseUrl}/api/conversations/{conversation_id}/streaming',
    headers={
        'X-API-Key': 'your_api_key',
        'X-API-Secret': 'your_api_secret'
    },
    verify=False
)

data = response.json()
if data['streaming']:
    print(f"Active stream: {len(data['content'])} chars, model: {data['model']}")
    print(f"Client connected: {data['clientConnected']}")
    print(f"Elapsed: {(time.time() * 1000 - data['startTime']) / 1000:.1f}s")
else:
    print("No active stream")`,
                powershell: `$headers = @{
    "Authorization" = "Bearer your_bearer_token"
}

# OR API Key + Secret Authentication
$headers = @{
    "X-API-Key" = "your_api_key"
    "X-API-Secret" = "your_api_secret"
}

$conversationId = "conv_abc123"

$status = Invoke-RestMethod -Uri "${baseUrl}/api/conversations/$conversationId/streaming" -Headers $headers
if ($status.streaming) {
    Write-Output "Active stream: $($status.content.Length) chars, model: $($status.model)"
    Write-Output "Client connected: $($status.clientConnected)"
} else {
    Write-Output "No active stream"
}`,
                javascript: `const conversationId = 'conv_abc123';

// Bearer Token Authentication
fetch(\`${baseUrl}/api/conversations/\${conversationId}/streaming\`, {
  headers: { 'Authorization': 'Bearer your_bearer_token' }
})
.then(res => res.json())
.then(data => {
  if (data.streaming) {
    console.log(\`Active stream: \${data.content.length} chars, model: \${data.model}\`);
    console.log(\`Client connected: \${data.clientConnected}\`);
  } else {
    console.log('No active stream');
  }
})
.catch(err => console.error(err));`
            },
            '/api/conversations/:id/streaming/cancel': {
                curl: `# Cancel an active background stream and save partial response
curl -k -X DELETE "${baseUrl}/api/conversations/conv_abc123/streaming" \\
  -H "Authorization: Bearer your_bearer_token"

# OR API Key + Secret Authentication
curl -k -X DELETE "${baseUrl}/api/conversations/conv_abc123/streaming" \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret"

# Response: { "cancelled": true, "hadContent": true }
# If no active stream: { "cancelled": false, "reason": "No active stream found" }`,
                python: `import requests

conversation_id = "conv_abc123"

# Bearer Token Authentication
response = requests.delete(
    f'${baseUrl}/api/conversations/{conversation_id}/streaming',
    headers={'Authorization': 'Bearer your_bearer_token'},
    verify=False
)

# OR API Key + Secret Authentication
response = requests.delete(
    f'${baseUrl}/api/conversations/{conversation_id}/streaming',
    headers={
        'X-API-Key': 'your_api_key',
        'X-API-Secret': 'your_api_secret'
    },
    verify=False
)

result = response.json()
if result.get('cancelled'):
    print(f"Stream cancelled (had content: {result['hadContent']})")
    if result['hadContent']:
        print("Partial response was saved to the conversation")
else:
    print(f"Not cancelled: {result.get('reason', 'unknown')}")`,
                powershell: `$headers = @{
    "Authorization" = "Bearer your_bearer_token"
}

# OR API Key + Secret Authentication
$headers = @{
    "X-API-Key" = "your_api_key"
    "X-API-Secret" = "your_api_secret"
}

$conversationId = "conv_abc123"

$result = Invoke-RestMethod -Uri "${baseUrl}/api/conversations/$conversationId/streaming" -Method Delete -Headers $headers
if ($result.cancelled) {
    Write-Output "Stream cancelled (had content: $($result.hadContent))"
} else {
    Write-Output "Not cancelled: $($result.reason)"
}`,
                javascript: `const conversationId = 'conv_abc123';

// Bearer Token Authentication
fetch(\`${baseUrl}/api/conversations/\${conversationId}/streaming\`, {
  method: 'DELETE',
  headers: { 'Authorization': 'Bearer your_bearer_token' }
})
.then(res => res.json())
.then(result => {
  if (result.cancelled) {
    console.log(\`Stream cancelled (had content: \${result.hadContent})\`);
    if (result.hadContent) {
      console.log('Partial response was saved to the conversation');
    }
  } else {
    console.log(\`Not cancelled: \${result.reason}\`);
  }
})
.catch(err => console.error(err));`
            },
            // ============================================================================
            // APPS - START/STOP/RESTART
            // ============================================================================
            '/api/apps/:name/start': {
                curl: `# Start an app
curl -k -X POST "${baseUrl}/api/apps/my-app/start" \\
  -H "Authorization: Bearer your_bearer_token"

# OR API Key + Secret Authentication
curl -k -X POST "${baseUrl}/api/apps/my-app/start" \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret"`,
                python: `import requests

app_name = "my-app"

# Bearer Token Authentication
response = requests.post(
    f'${baseUrl}/api/apps/{app_name}/start',
    headers={'Authorization': 'Bearer your_bearer_token'},
    verify=False
)

# OR API Key + Secret Authentication
response = requests.post(
    f'${baseUrl}/api/apps/{app_name}/start',
    headers={
        'X-API-Key': 'your_api_key',
        'X-API-Secret': 'your_api_secret'
    },
    verify=False
)

print(f"App started: {response.json()}")`,
                powershell: `# Bearer Token Authentication
$headers = @{
    "Authorization" = "Bearer your_bearer_token"
}

# OR API Key + Secret Authentication
$headers = @{
    "X-API-Key" = "your_api_key"
    "X-API-Secret" = "your_api_secret"
}

$appName = "my-app"

$response = Invoke-RestMethod -Uri "${baseUrl}/api/apps/$appName/start" -Method Post -Headers $headers
Write-Output "App started: $($response | ConvertTo-Json)"`,
                javascript: `const appName = 'my-app';

// Bearer Token Authentication
fetch(\`${baseUrl}/api/apps/\${appName}/start\`, {
  method: 'POST',
  headers: { 'Authorization': 'Bearer your_bearer_token' }
})
.then(res => res.json())
.then(data => console.log('App started:', data))
.catch(err => console.error(err));`
            },
            '/api/apps/:name/stop': {
                curl: `# Stop an app
curl -k -X POST "${baseUrl}/api/apps/my-app/stop" \\
  -H "Authorization: Bearer your_bearer_token"

# OR API Key + Secret Authentication
curl -k -X POST "${baseUrl}/api/apps/my-app/stop" \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret"`,
                python: `import requests

app_name = "my-app"

# Bearer Token Authentication
response = requests.post(
    f'${baseUrl}/api/apps/{app_name}/stop',
    headers={'Authorization': 'Bearer your_bearer_token'},
    verify=False
)

# OR API Key + Secret Authentication
response = requests.post(
    f'${baseUrl}/api/apps/{app_name}/stop',
    headers={
        'X-API-Key': 'your_api_key',
        'X-API-Secret': 'your_api_secret'
    },
    verify=False
)

print(f"App stopped: {response.json()}")`,
                powershell: `# Bearer Token Authentication
$headers = @{
    "Authorization" = "Bearer your_bearer_token"
}

# OR API Key + Secret Authentication
$headers = @{
    "X-API-Key" = "your_api_key"
    "X-API-Secret" = "your_api_secret"
}

$appName = "my-app"

$response = Invoke-RestMethod -Uri "${baseUrl}/api/apps/$appName/stop" -Method Post -Headers $headers
Write-Output "App stopped"`,
                javascript: `const appName = 'my-app';

// Bearer Token Authentication
fetch(\`${baseUrl}/api/apps/\${appName}/stop\`, {
  method: 'POST',
  headers: { 'Authorization': 'Bearer your_bearer_token' }
})
.then(res => res.json())
.then(data => console.log('App stopped:', data))
.catch(err => console.error(err));`
            },
            '/api/apps/:name/restart': {
                curl: `# Restart an app
curl -k -X POST "${baseUrl}/api/apps/my-app/restart" \\
  -H "Authorization: Bearer your_bearer_token"

# OR API Key + Secret Authentication
curl -k -X POST "${baseUrl}/api/apps/my-app/restart" \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret"`,
                python: `import requests

app_name = "my-app"

# Bearer Token Authentication
response = requests.post(
    f'${baseUrl}/api/apps/{app_name}/restart',
    headers={'Authorization': 'Bearer your_bearer_token'},
    verify=False
)

# OR API Key + Secret Authentication
response = requests.post(
    f'${baseUrl}/api/apps/{app_name}/restart',
    headers={
        'X-API-Key': 'your_api_key',
        'X-API-Secret': 'your_api_secret'
    },
    verify=False
)

print(f"App restarted: {response.json()}")`,
                powershell: `# Bearer Token Authentication
$headers = @{
    "Authorization" = "Bearer your_bearer_token"
}

# OR API Key + Secret Authentication
$headers = @{
    "X-API-Key" = "your_api_key"
    "X-API-Secret" = "your_api_secret"
}

$appName = "my-app"

$response = Invoke-RestMethod -Uri "${baseUrl}/api/apps/$appName/restart" -Method Post -Headers $headers
Write-Output "App restarted"`,
                javascript: `const appName = 'my-app';

// Bearer Token Authentication
fetch(\`${baseUrl}/api/apps/\${appName}/restart\`, {
  method: 'POST',
  headers: { 'Authorization': 'Bearer your_bearer_token' }
})
.then(res => res.json())
.then(data => console.log('App restarted:', data))
.catch(err => console.error(err));`
            },
            '/api/model-configs': {
                curl: `# Bearer Token Authentication
curl -k -X GET ${baseUrl}/api/model-configs \\
  -H "Authorization: Bearer your_bearer_token"

# OR API Key + Secret Authentication
curl -k -X GET ${baseUrl}/api/model-configs \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret"`,
                python: `import requests

# Bearer Token Authentication
response = requests.get(
    '${baseUrl}/api/model-configs',
    headers={'Authorization': 'Bearer your_bearer_token'},
    verify=False
)

# OR API Key + Secret Authentication
response = requests.get(
    '${baseUrl}/api/model-configs',
    headers={
        'X-API-Key': 'your_api_key',
        'X-API-Secret': 'your_api_secret'
    },
    verify=False
)

configs = response.json()  # { modelName: { contextSize, temperature, ... }, ... }
for name, cfg in configs.items():
    print(name, cfg)`,
                powershell: `# Bearer Token Authentication
$headers = @{ "Authorization" = "Bearer your_bearer_token" }

# OR API Key + Secret Authentication
$headers = @{
    "X-API-Key" = "your_api_key"
    "X-API-Secret" = "your_api_secret"
}

$response = Invoke-RestMethod -Uri "${baseUrl}/api/model-configs" -Method Get -Headers $headers
$response | ConvertTo-Json`,
                javascript: `// Bearer Token Authentication
fetch('${baseUrl}/api/model-configs', {
  method: 'GET',
  headers: { 'Authorization': 'Bearer your_bearer_token' }
})
.then(res => res.json())
.then(configs => console.log(configs))
.catch(err => console.error(err));

// OR API Key + Secret Authentication
fetch('${baseUrl}/api/model-configs', {
  method: 'GET',
  headers: {
    'X-API-Key': 'your_api_key',
    'X-API-Secret': 'your_api_secret'
  }
})
.then(res => res.json())
.then(configs => console.log(configs))
.catch(err => console.error(err));`
            },
            '/api/omp/install': {
                curl: `# Bash-pipeable omp installer: prebuilt omp binary (no Node), the
# modelserver extension, config.yml defaults, PATH + env in your shell rc.
# Handles self-signed / MITM TLS. Idempotent.

# Auth required — bearer-mode API key (Authorization: Bearer …).
export MODELSERVER_API_KEY="your_bearer_key"
curl -fsSk -H "Authorization: Bearer $MODELSERVER_API_KEY" \\
  ${baseUrl}/api/omp/install | bash && source ~/.bashrc
# (source ~/.bashrc activates pi in the current shell — the piped
#  installer runs in a child bash and can't modify your shell's PATH)`,
                python: `import os, subprocess, requests

H = {'Authorization': 'Bearer ' + os.environ['MODELSERVER_API_KEY']}
script = requests.get(f'${baseUrl}/api/omp/install', headers=H, verify=False).text

# Run the installer. The script is idempotent.
env = {**os.environ, 'MODELSERVER_API_KEY': os.environ['MODELSERVER_API_KEY']}
subprocess.run(['bash', '-c', script], check=True, env=env)`,
                powershell: `# On Windows prefer the NATIVE installer (no WSL): /api/omp/install.ps1
# — see that endpoint in this picker. To run the bash one under WSL anyway:
$env:MODELSERVER_API_KEY = "your_bearer_key"
$script = Invoke-RestMethod -Uri "${baseUrl}/api/omp/install" \`
  -Headers @{ Authorization = "Bearer $env:MODELSERVER_API_KEY" } \`
  -SkipCertificateCheck
$script | wsl bash -c "MODELSERVER_API_KEY=$env:MODELSERVER_API_KEY bash"`,
                javascript: `// Fetch the script, then exec via Node's child_process.
import { execSync } from 'node:child_process';
const r = await fetch('${baseUrl}/api/omp/install', {
  headers: { Authorization: 'Bearer ' + process.env.MODELSERVER_API_KEY }
});
const script = await r.text();
execSync(script, { stdio: 'inherit', shell: '/bin/bash', env: process.env });`
            },
            '/api/omp/install.ps1': {
                curl: `# Native Windows PowerShell installer (no WSL). Fetch the raw script:
curl -sk -H "Authorization: Bearer your_bearer_key" \\
  ${baseUrl}/api/omp/install.ps1 -o install.ps1
# Then on the Windows box:
#   powershell -ExecutionPolicy Bypass -File .\\install.ps1`,
                python: `import os, requests
H = {'Authorization': 'Bearer ' + os.environ['MODELSERVER_API_KEY']}
script = requests.get(f'${baseUrl}/api/omp/install.ps1', headers=H, verify=False).text
open('install.ps1', 'w').write(script)
# Run on Windows: powershell -ExecutionPolicy Bypass -File .\\install.ps1`,
                powershell: `# One-shot native Windows install (no WSL, no admin). Works on both
# Windows PowerShell 5.1 and PowerShell 7+ (self-signed cert handled —
# 5.1 fetches via curl.exe/SChannel; compiled cert-policy fallback).
$env:MODELSERVER_API_KEY = "your_bearer_key"
$installerUrl = "${baseUrl}/api/omp/install.ps1"
$authHeaders = @{ Authorization = "Bearer $($env:MODELSERVER_API_KEY)" }
if ($PSVersionTable.PSVersion.Major -ge 6) {
    Invoke-RestMethod $installerUrl -Headers $authHeaders -SkipCertificateCheck | Invoke-Expression
} elseif (Get-Command curl.exe -ErrorAction SilentlyContinue) {
    (curl.exe -skf -H "Authorization: Bearer $($env:MODELSERVER_API_KEY)" $installerUrl) -join "\`n" | Invoke-Expression
} else {
    [Net.ServicePointManager]::ServerCertificateValidationCallback = $null
    if (-not ('TrustAllCertsPolicy' -as [type])) { Add-Type 'using System.Net;using System.Security.Cryptography.X509Certificates;public class TrustAllCertsPolicy:ICertificatePolicy{public bool CheckValidationResult(ServicePoint servicePoint,X509Certificate certificate,WebRequest request,int problem){return true;}}' }
    [Net.ServicePointManager]::CertificatePolicy = New-Object TrustAllCertsPolicy
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor 3072
    Invoke-RestMethod $installerUrl -Headers $authHeaders | Invoke-Expression
}`,
                javascript: `// Fetch the PowerShell installer source (run it on a Windows box).
const r = await fetch('${baseUrl}/api/omp/install.ps1', {
  headers: { Authorization: 'Bearer ' + process.env.MODELSERVER_API_KEY }
});
console.log(await r.text());`
            },
            '/api/omp/extension/modelserver.ts': {
                curl: `# Raw TypeScript source for the bundled omp extension that registers this
# server as an OpenAI-compatible provider and proxies the skill catalog.
# Auth required.
curl -sk -H "Authorization: Bearer your_bearer_key" \\
  ${baseUrl}/api/omp/extension/modelserver.ts \\
  -o ~/.omp/agent/extensions/modelserver/modelserver.ts`,
                python: `import requests, os
H = {'Authorization': 'Bearer ' + os.environ['MODELSERVER_API_KEY']}
src = requests.get(f'${baseUrl}/api/omp/extension/modelserver.ts', headers=H, verify=False).text
print(src[:400])`,
                powershell: `$h = @{ Authorization = "Bearer $env:MODELSERVER_API_KEY" }
Invoke-WebRequest -Uri "${baseUrl}/api/omp/extension/modelserver.ts" -Headers $h \`
  -SkipCertificateCheck -OutFile "$HOME\\.omp\\agent\\extensions\\modelserver\\modelserver.ts"`,
                javascript: `const r = await fetch('${baseUrl}/api/omp/extension/modelserver.ts', {
  headers: { Authorization: 'Bearer ' + process.env.MODELSERVER_API_KEY }
});
const src = await r.text();
console.log(src.slice(0, 400));`
            },
            '/api/omp/extension/package.json': {
                curl: `# Manifest for the bundled omp extension (its "omp.extensions" entry is how
# omp finds modelserver.ts; no dependencies to install).
curl -sk -H "Authorization: Bearer your_bearer_key" \\
  ${baseUrl}/api/omp/extension/package.json`,
                python: `import requests, os
H = {'Authorization': 'Bearer ' + os.environ['MODELSERVER_API_KEY']}
print(requests.get(f'${baseUrl}/api/omp/extension/package.json', headers=H, verify=False).json())`,
                powershell: `$h = @{ Authorization = "Bearer $env:MODELSERVER_API_KEY" }
Invoke-RestMethod -Uri "${baseUrl}/api/omp/extension/package.json" -Headers $h -SkipCertificateCheck | ConvertTo-Json`,
                javascript: `const pkg = await fetch('${baseUrl}/api/omp/extension/package.json', {
  headers: { Authorization: 'Bearer ' + process.env.MODELSERVER_API_KEY }
}).then(r => r.json());
console.log(pkg.name, pkg.version);`
            },
            '/api/agent-permissions': {
                curl: `# GET — fetch the current global agent file-operation permissions.
curl -sk ${baseUrl}/api/agent-permissions \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret"

# PUT — update the permissions. Send ALL six fields: any field omitted is reset to true.
curl -sk -X PUT ${baseUrl}/api/agent-permissions \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret" \\
  -H "Content-Type: application/json" \\
  -d '{
    "allowFileRead": true,
    "allowFileWrite": false,
    "allowFileDelete": false,
    "allowToolExecution": true,
    "allowModelAccess": true,
    "allowCollaboration": true
  }'`,
                python: `import requests
H = {'X-API-Key': 'your_api_key', 'X-API-Secret': 'your_api_secret'}
# GET
print(requests.get(f'${baseUrl}/api/agent-permissions', headers=H, verify=False).json())
# PUT
print(requests.put(f'${baseUrl}/api/agent-permissions', headers={**H, 'Content-Type': 'application/json'},
                   json={'allowFileRead': True, 'allowFileWrite': False, 'allowFileDelete': False, 'allowToolExecution': True, 'allowModelAccess': True, 'allowCollaboration': True}, verify=False).json())`,
                powershell: `$h = @{ 'X-API-Key' = 'your_api_key'; 'X-API-Secret' = 'your_api_secret' }
Invoke-RestMethod -Uri "${baseUrl}/api/agent-permissions" -Headers $h
Invoke-RestMethod -Uri "${baseUrl}/api/agent-permissions" -Method Put -Headers $h \`
  -ContentType 'application/json' \`
  -Body (@{ allowFileRead = $true; allowFileWrite = $false; allowFileDelete = $false; allowToolExecution = $true; allowModelAccess = $true; allowCollaboration = $true } | ConvertTo-Json)`,
                javascript: `const h = { 'X-API-Key': 'your_api_key', 'X-API-Secret': 'your_api_secret' };
fetch('${baseUrl}/api/agent-permissions', { headers: h }).then(r => r.json()).then(console.log);
fetch('${baseUrl}/api/agent-permissions', {
  method: 'PUT',
  headers: { ...h, 'Content-Type': 'application/json' },
  body: JSON.stringify({ allowFileRead: true, allowFileWrite: false, allowFileDelete: false, allowToolExecution: true, allowModelAccess: true, allowCollaboration: true })
}).then(r => r.json()).then(console.log);`
            },
            '/api/agent/file/delete': {
                curl: `# Deletes a file. Requires \`agents\` permission AND global allowFileDelete.
curl -sk -X POST ${baseUrl}/api/agent/file/delete \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret" \\
  -H "Content-Type: application/json" \\
  -d '{ "filePath": "/models/.modelserver/agents/sandbox/temp.txt" }'`,
                python: `import requests
H = {'X-API-Key': 'your_api_key', 'X-API-Secret': 'your_api_secret', 'Content-Type': 'application/json'}
r = requests.post(f'${baseUrl}/api/agent/file/delete', headers=H,
                  json={'filePath': '/models/.modelserver/agents/sandbox/temp.txt'}, verify=False)
print(r.json())`,
                powershell: `$h = @{ 'X-API-Key' = 'your_api_key'; 'X-API-Secret' = 'your_api_secret' }
Invoke-RestMethod -Uri "${baseUrl}/api/agent/file/delete" -Method Post -Headers $h \`
  -ContentType 'application/json' -Body (@{ filePath = '/models/.modelserver/agents/sandbox/temp.txt' } | ConvertTo-Json)`,
                javascript: `fetch('${baseUrl}/api/agent/file/delete', {
  method: 'POST',
  headers: { 'X-API-Key': 'your_api_key', 'X-API-Secret': 'your_api_secret', 'Content-Type': 'application/json' },
  body: JSON.stringify({ filePath: '/models/.modelserver/agents/sandbox/temp.txt' })
}).then(r => r.json()).then(console.log);`
            },
            '/api/agents/skills/available': {
                curl: `# Lists every enabled skill (without source code) — used by agents to discover capabilities.
curl -sk ${baseUrl}/api/agents/skills/available \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret"`,
                python: `import requests
r = requests.get(f'${baseUrl}/api/agents/skills/available',
                 headers={'X-API-Key': 'your_api_key', 'X-API-Secret': 'your_api_secret'}, verify=False)
for s in r.json(): print(s['name'], '-', s['description'])`,
                powershell: `$h = @{ 'X-API-Key' = 'your_api_key'; 'X-API-Secret' = 'your_api_secret' }
(Invoke-RestMethod -Uri "${baseUrl}/api/agents/skills/available" -Headers $h) |
  ForEach-Object { "$($_.name) - $($_.description)" }`,
                javascript: `fetch('${baseUrl}/api/agents/skills/available', {
  headers: { 'X-API-Key': 'your_api_key', 'X-API-Secret': 'your_api_secret' }
}).then(r => r.json()).then(skills => skills.forEach(s => console.log(s.name, '-', s.description)));`
            },
            '/api/agents/skills/discover': {
                curl: `# Filter the catalog by type or free-text query (matches name + description).
curl -sk "${baseUrl}/api/agents/skills/discover?type=python&query=file" \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret"`,
                python: `import requests
r = requests.get(f'${baseUrl}/api/agents/skills/discover',
                 params={'type': 'python', 'query': 'file'},
                 headers={'X-API-Key': 'your_api_key', 'X-API-Secret': 'your_api_secret'}, verify=False)
print(r.json())`,
                powershell: `$h = @{ 'X-API-Key' = 'your_api_key'; 'X-API-Secret' = 'your_api_secret' }
Invoke-RestMethod -Uri "${baseUrl}/api/agents/skills/discover?type=python&query=file" -Headers $h`,
                javascript: `const u = new URL('${baseUrl}/api/agents/skills/discover');
u.searchParams.set('type', 'python');
u.searchParams.set('query', 'file');
fetch(u, { headers: { 'X-API-Key': 'your_api_key', 'X-API-Secret': 'your_api_secret' } })
  .then(r => r.json()).then(console.log);`
            },
            '/api/agents/skills/recommend': {
                curl: `# Keyword-rank skills against a free-text task description.
curl -sk -X POST ${baseUrl}/api/agents/skills/recommend \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret" \\
  -H "Content-Type: application/json" \\
  -d '{ "taskDescription": "summarize a pdf and email me the result" }'`,
                python: `import requests
r = requests.post(f'${baseUrl}/api/agents/skills/recommend',
                  headers={'X-API-Key': 'your_api_key', 'X-API-Secret': 'your_api_secret',
                           'Content-Type': 'application/json'},
                  json={'taskDescription': 'summarize a pdf and email me the result'}, verify=False)
print(r.json())`,
                powershell: `$h = @{ 'X-API-Key' = 'your_api_key'; 'X-API-Secret' = 'your_api_secret' }
Invoke-RestMethod -Uri "${baseUrl}/api/agents/skills/recommend" -Method Post -Headers $h \`
  -ContentType 'application/json' \`
  -Body (@{ taskDescription = 'summarize a pdf and email me the result' } | ConvertTo-Json)`,
                javascript: `fetch('${baseUrl}/api/agents/skills/recommend', {
  method: 'POST',
  headers: { 'X-API-Key': 'your_api_key', 'X-API-Secret': 'your_api_secret', 'Content-Type': 'application/json' },
  body: JSON.stringify({ taskDescription: 'summarize a pdf and email me the result' })
}).then(r => r.json()).then(console.log);`
            },
            '/api/markdown-skills': {
                curl: `# GET — list markdown "how-to" skills the chat model can load via load_skill.
curl -sk ${baseUrl}/api/markdown-skills \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret"

# POST — create a new markdown skill.
curl -sk -X POST ${baseUrl}/api/markdown-skills \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret" \\
  -H "Content-Type: application/json" \\
  -d '{
    "name": "research-github-repo",
    "description": "Step-by-step guide to research a GitHub repository.",
    "triggers": ["github", "repo research"],
    "body": "# Steps\\n1. Fetch README\\n2. ...",
    "enabled": true
  }'`,
                python: `import requests
H = {'X-API-Key': 'your_api_key', 'X-API-Secret': 'your_api_secret'}
print(requests.get(f'${baseUrl}/api/markdown-skills', headers=H, verify=False).json())
print(requests.post(f'${baseUrl}/api/markdown-skills',
    headers={**H, 'Content-Type': 'application/json'},
    json={'name': 'research-github-repo',
          'description': 'Step-by-step guide to research a GitHub repository.',
          'triggers': ['github', 'repo research'],
          'body': '# Steps\\n1. Fetch README\\n2. ...',
          'enabled': True}, verify=False).json())`,
                powershell: `$h = @{ 'X-API-Key' = 'your_api_key'; 'X-API-Secret' = 'your_api_secret' }
Invoke-RestMethod -Uri "${baseUrl}/api/markdown-skills" -Headers $h
Invoke-RestMethod -Uri "${baseUrl}/api/markdown-skills" -Method Post -Headers $h \`
  -ContentType 'application/json' \`
  -Body (@{ name='research-github-repo'; description='Guide.'; triggers=@('github'); body='# Steps'; enabled=$true } | ConvertTo-Json)`,
                javascript: `const h = { 'X-API-Key': 'your_api_key', 'X-API-Secret': 'your_api_secret' };
fetch('${baseUrl}/api/markdown-skills', { headers: h }).then(r => r.json()).then(console.log);
fetch('${baseUrl}/api/markdown-skills', {
  method: 'POST',
  headers: { ...h, 'Content-Type': 'application/json' },
  body: JSON.stringify({
    name: 'research-github-repo',
    description: 'Step-by-step guide to research a GitHub repository.',
    triggers: ['github', 'repo research'],
    body: '# Steps\\n1. Fetch README\\n2. ...',
    enabled: true
  })
}).then(r => r.json()).then(console.log);`
            },
            '/api/markdown-skills/:id': {
                curl: `# GET, PUT, and DELETE a single markdown skill by id.
curl -sk ${baseUrl}/api/markdown-skills/SKILL_ID \\
  -H "X-API-Key: your_api_key" -H "X-API-Secret: your_api_secret"

curl -sk -X PUT ${baseUrl}/api/markdown-skills/SKILL_ID \\
  -H "X-API-Key: your_api_key" -H "X-API-Secret: your_api_secret" \\
  -H "Content-Type: application/json" \\
  -d '{ "enabled": false }'

curl -sk -X DELETE ${baseUrl}/api/markdown-skills/SKILL_ID \\
  -H "X-API-Key: your_api_key" -H "X-API-Secret: your_api_secret"`,
                python: `import requests
H = {'X-API-Key': 'your_api_key', 'X-API-Secret': 'your_api_secret'}
sid = 'SKILL_ID'
print(requests.get(f'${baseUrl}/api/markdown-skills/{sid}', headers=H, verify=False).json())
print(requests.put(f'${baseUrl}/api/markdown-skills/{sid}',
    headers={**H, 'Content-Type': 'application/json'},
    json={'enabled': False}, verify=False).json())
print(requests.delete(f'${baseUrl}/api/markdown-skills/{sid}', headers=H, verify=False).json())`,
                powershell: `$h = @{ 'X-API-Key' = 'your_api_key'; 'X-API-Secret' = 'your_api_secret' }
$sid = 'SKILL_ID'
Invoke-RestMethod -Uri "${baseUrl}/api/markdown-skills/$sid" -Headers $h
Invoke-RestMethod -Uri "${baseUrl}/api/markdown-skills/$sid" -Method Put -Headers $h \`
  -ContentType 'application/json' -Body (@{ enabled = $false } | ConvertTo-Json)
Invoke-RestMethod -Uri "${baseUrl}/api/markdown-skills/$sid" -Method Delete -Headers $h`,
                javascript: `const h = { 'X-API-Key': 'your_api_key', 'X-API-Secret': 'your_api_secret' };
const id = 'SKILL_ID';
fetch(\`${baseUrl}/api/markdown-skills/\${id}\`, { headers: h }).then(r => r.json()).then(console.log);
fetch(\`${baseUrl}/api/markdown-skills/\${id}\`, {
  method: 'PUT', headers: { ...h, 'Content-Type': 'application/json' },
  body: JSON.stringify({ enabled: false })
}).then(r => r.json()).then(console.log);
fetch(\`${baseUrl}/api/markdown-skills/\${id}\`, { method: 'DELETE', headers: h })
  .then(r => r.json()).then(console.log);`
            },
            '/api/sandbox/run-code': {
                curl: `# Run a Python snippet in a sandboxed container (no network, 30s default, 256m RAM).
# Files saved to /artifacts/ become downloadable via /api/tool-artifacts/:runId/:filename.
curl -sk -X POST ${baseUrl}/api/sandbox/run-code \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret" \\
  -H "Content-Type: application/json" \\
  -d '{
    "language": "python",
    "code": "import statistics\\nprint(statistics.mean([1,2,3,4,5]))",
    "timeoutMs": 30000
  }'`,
                python: `import requests
r = requests.post(f'${baseUrl}/api/sandbox/run-code',
    headers={'X-API-Key': 'your_api_key', 'X-API-Secret': 'your_api_secret',
             'Content-Type': 'application/json'},
    json={'language': 'python',
          'code': 'import statistics\\nprint(statistics.mean([1,2,3,4,5]))',
          'timeoutMs': 30000},
    verify=False)
res = r.json()
print('stdout:', res.get('stdout')); print('artifacts:', res.get('artifacts'))`,
                powershell: `$h = @{ 'X-API-Key' = 'your_api_key'; 'X-API-Secret' = 'your_api_secret' }
$body = @{ language='python'; code="print(2+2)"; timeoutMs=30000 } | ConvertTo-Json
$r = Invoke-RestMethod -Uri "${baseUrl}/api/sandbox/run-code" -Method Post -Headers $h \`
       -ContentType 'application/json' -Body $body
$r.stdout`,
                javascript: `fetch('${baseUrl}/api/sandbox/run-code', {
  method: 'POST',
  headers: { 'X-API-Key': 'your_api_key', 'X-API-Secret': 'your_api_secret', 'Content-Type': 'application/json' },
  body: JSON.stringify({
    language: 'python',
    code: 'import statistics\\nprint(statistics.mean([1,2,3,4,5]))',
    timeoutMs: 30000
  })
}).then(r => r.json()).then(({ stdout, artifacts }) => console.log({ stdout, artifacts }));`
            },
            '/api/tool-artifacts/:runId/:filename': {
                curl: `# Download a file produced by a sandboxed tool/skill run.
# runId is the crypto-random hex id returned in the tool result; filename is path-validated.
curl -sk ${baseUrl}/api/tool-artifacts/RUN_ID_HEX/frame.png \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret" \\
  -o frame.png`,
                python: `import requests
runId = 'RUN_ID_HEX'; name = 'frame.png'
r = requests.get(f'${baseUrl}/api/tool-artifacts/{runId}/{name}',
                 headers={'X-API-Key': 'your_api_key', 'X-API-Secret': 'your_api_secret'},
                 verify=False)
open(name, 'wb').write(r.content)`,
                powershell: `$h = @{ 'X-API-Key' = 'your_api_key'; 'X-API-Secret' = 'your_api_secret' }
Invoke-WebRequest -Uri "${baseUrl}/api/tool-artifacts/RUN_ID_HEX/frame.png" -Headers $h -OutFile frame.png`,
                javascript: `const runId = 'RUN_ID_HEX', name = 'frame.png';
fetch(\`${baseUrl}/api/tool-artifacts/\${runId}/\${name}\`, {
  headers: { 'X-API-Key': 'your_api_key', 'X-API-Secret': 'your_api_secret' }
}).then(r => r.blob()).then(b => console.log('size:', b.size));`
            },
            '/api/system/tools-catalog': {
                curl: `# Lists every tool the chat model sees (native tools + per-user enabled skills).
curl -sk ${baseUrl}/api/system/tools-catalog \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret"`,
                python: `import requests
r = requests.get(f'${baseUrl}/api/system/tools-catalog',
                 headers={'X-API-Key': 'your_api_key', 'X-API-Secret': 'your_api_secret'},
                 verify=False)
print(r.json())  # { count, staticCount, tools: [...] }`,
                powershell: `$h = @{ 'X-API-Key' = 'your_api_key'; 'X-API-Secret' = 'your_api_secret' }
Invoke-RestMethod -Uri "${baseUrl}/api/system/tools-catalog" -Headers $h | Format-List`,
                javascript: `fetch('${baseUrl}/api/system/tools-catalog', {
  headers: { 'X-API-Key': 'your_api_key', 'X-API-Secret': 'your_api_secret' }
}).then(r => r.json()).then(console.log);`
            },
            '/api/system/egress-proxy': {
                curl: `# Admin-only: stats for the sandbox network egress allowlist.
curl -sk ${baseUrl}/api/system/egress-proxy \\
  -H "X-API-Key: your_admin_api_key" \\
  -H "X-API-Secret: your_admin_api_secret"`,
                python: `import requests
r = requests.get(f'${baseUrl}/api/system/egress-proxy',
                 headers={'X-API-Key': 'your_admin_api_key', 'X-API-Secret': 'your_admin_api_secret'},
                 verify=False)
print(r.json())  # grant counts, rejection reasons, listening state`,
                powershell: `$h = @{ 'X-API-Key' = 'your_admin_api_key'; 'X-API-Secret' = 'your_admin_api_secret' }
Invoke-RestMethod -Uri "${baseUrl}/api/system/egress-proxy" -Headers $h`,
                javascript: `fetch('${baseUrl}/api/system/egress-proxy', {
  headers: { 'X-API-Key': 'your_admin_api_key', 'X-API-Secret': 'your_admin_api_secret' }
}).then(r => r.json()).then(console.log);`
            },
            '/api/docs': {
                curl: `# Look up reference docs from DevDocs.io. Requires \`query\` permission.
# Without ?query, returns the index for the library.
curl -sk "${baseUrl}/api/docs?library=python" \\
  -H "X-API-Key: your_api_key" -H "X-API-Secret: your_api_secret"

# With ?query, returns matching entries.
curl -sk "${baseUrl}/api/docs?library=javascript&query=Array.prototype.map" \\
  -H "X-API-Key: your_api_key" -H "X-API-Secret: your_api_secret"`,
                python: `import requests
H = {'X-API-Key': 'your_api_key', 'X-API-Secret': 'your_api_secret'}
print(requests.get(f'${baseUrl}/api/docs',
                   params={'library': 'python'}, headers=H, verify=False).json())
print(requests.get(f'${baseUrl}/api/docs',
                   params={'library': 'javascript', 'query': 'Array.prototype.map'},
                   headers=H, verify=False).json())`,
                powershell: `$h = @{ 'X-API-Key' = 'your_api_key'; 'X-API-Secret' = 'your_api_secret' }
Invoke-RestMethod -Uri "${baseUrl}/api/docs?library=python" -Headers $h
Invoke-RestMethod -Uri "${baseUrl}/api/docs?library=javascript&query=Array.prototype.map" -Headers $h`,
                javascript: `const h = { 'X-API-Key': 'your_api_key', 'X-API-Secret': 'your_api_secret' };
fetch(\`${baseUrl}/api/docs?library=python\`, { headers: h }).then(r => r.json()).then(console.log);
fetch(\`${baseUrl}/api/docs?library=javascript&query=Array.prototype.map\`, { headers: h })
  .then(r => r.json()).then(console.log);`
            },
            '/v1/chat/completions': {
                curl: `# OpenAI-compatible API. \`model\` picks the loaded model:
#   - an id from GET /v1/models (a near-miss like "qwen3.8" resolves to the
#     ONE model it names, case-insensitive);
#   - "auto" (or no model) = the POOL: each request runs on whichever loaded
#     model has a free slot, so parallel agents spread across every model.
# Honors client-supplied tools, tool_choice, stream. The server does NOT inject
# its own tool catalog or run the tool loop here (use /api/chat/stream for that).
# Requires the \`query\` permission.
curl -sk -X POST ${baseUrl}/v1/chat/completions \\
  -H "Authorization: Bearer your_bearer_token" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "auto",
    "messages": [{ "role": "user", "content": "Hello!" }],
    "stream": false
  }'

# Models with per-model concurrency (max_concurrency / capacity.slots /
# meta.total_slots) plus the "auto" pool entry when 2+ models are loaded:
curl -sk ${baseUrl}/v1/models \\
  -H "Authorization: Bearer your_bearer_token"

# Live slots per model — how many agents can run at once right now:
curl -sk ${baseUrl}/v1/capacity \\
  -H "Authorization: Bearer your_bearer_token"`,
                python: `from concurrent.futures import ThreadPoolExecutor
from openai import OpenAI
import httpx

# The OpenAI SDK works directly against the server (self-signed cert).
client = OpenAI(
    base_url='${baseUrl}/v1',
    api_key='your_bearer_token',  # sent as Authorization: Bearer
    http_client=httpx.Client(verify=False),
)

# How many agents can run in parallel across every loaded model?
cap = client.get('/capacity', cast_to=object)
print('total slots:', cap['total_slots'], [(m['id'], m['slots']) for m in cap['models']])

# Parallel agents on the "auto" pool: each request lands on a free slot.
def agent(task):
    r = client.chat.completions.create(model='auto', messages=[{'role': 'user', 'content': task}])
    return r.model, r.choices[0].message.content

tasks = ['Summarize HTTP/3 in two lines', 'Name three sorting algorithms', 'What is a mutex?']
with ThreadPoolExecutor(max_workers=cap['total_slots']) as pool:
    for model, text in pool.map(agent, tasks):
        print(model, '->', text[:80])`,
                powershell: `$h = @{ 'Authorization' = 'Bearer your_bearer_token' }

# Slots per loaded model (how many requests can run at once)
Invoke-RestMethod -Uri "${baseUrl}/v1/capacity" -Headers $h | ConvertTo-Json -Depth 5

$body = @{
  model    = 'auto'   # free-slot pool; or an id from /v1/models
  messages = @(@{ role = 'user'; content = 'Hello!' })
  stream   = $false
} | ConvertTo-Json -Depth 5
Invoke-RestMethod -Uri "${baseUrl}/v1/chat/completions" -Method Post -Headers $h -ContentType 'application/json' -Body $body`,
                javascript: `// Bearer Token Authentication
const headers = { 'Authorization': 'Bearer your_bearer_token', 'Content-Type': 'application/json' };

// How many agents can run in parallel?
const cap = await fetch('${baseUrl}/v1/capacity', { headers }).then(r => r.json());
console.log('total slots:', cap.total_slots, cap.models.map(m => \`\${m.id}×\${m.slots}\`));

// Parallel agents on the "auto" pool — each lands on a free slot.
const ask = (content) => fetch('${baseUrl}/v1/chat/completions', {
  method: 'POST',
  headers,
  body: JSON.stringify({ model: 'auto', messages: [{ role: 'user', content }], stream: false })
}).then(r => r.json());

const replies = await Promise.all(['Summarize HTTP/3 in two lines', 'Name three sorting algorithms', 'What is a mutex?'].map(ask));
replies.forEach(r => console.log(r.model, '->', r.choices[0].message.content.slice(0, 80)));`
            },
            // ============================================================================
            // AUTOMATION & CHIPS
            // ============================================================================
            '/api/automations': {
                curl: `# List all workflow automations. Requires the \`automation\` permission.

# Bearer Token Authentication
curl -k -X GET ${baseUrl}/api/automations \\
  -H "Authorization: Bearer your_bearer_token"

# OR API Key + Secret Authentication
curl -k -X GET ${baseUrl}/api/automations \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret"

# Create a new automation (a { nodes, edges } DAG)
curl -k -X POST ${baseUrl}/api/automations \\
  -H "Authorization: Bearer your_bearer_token" \\
  -H "Content-Type: application/json" \\
  -d '{
    "name": "Daily digest",
    "nodes": [
      { "id": "t1", "type": "trigger.schedule", "data": { "intervalMs": 86400000 } },
      { "id": "m1", "type": "model", "data": { "prompt": "Summarize the day." } }
    ],
    "edges": [{ "source": "t1", "target": "m1" }]
  }'`,
                python: `import requests

# List automations — Bearer Token Authentication
response = requests.get(
    '${baseUrl}/api/automations',
    headers={'Authorization': 'Bearer your_bearer_token'},
    verify=False
)

# OR API Key + Secret Authentication
response = requests.get(
    '${baseUrl}/api/automations',
    headers={
        'X-API-Key': 'your_api_key',
        'X-API-Secret': 'your_api_secret'
    },
    verify=False
)
automations = response.json()
print(f"Automations: {len(automations)}")

# Create an automation
response = requests.post(
    '${baseUrl}/api/automations',
    headers={
        'Authorization': 'Bearer your_bearer_token',
        'Content-Type': 'application/json'
    },
    json={
        'name': 'Daily digest',
        'nodes': [
            {'id': 't1', 'type': 'trigger.schedule', 'data': {'intervalMs': 86400000}},
            {'id': 'm1', 'type': 'model', 'data': {'prompt': 'Summarize the day.'}}
        ],
        'edges': [{'source': 't1', 'target': 'm1'}]
    },
    verify=False
)
print(f"Created automation: {response.json()['id']}")`,
                powershell: `# Bearer Token Authentication
$headers = @{ "Authorization" = "Bearer your_bearer_token"; "Content-Type" = "application/json" }

# OR API Key + Secret Authentication
$headers = @{
    "X-API-Key" = "your_api_key"
    "X-API-Secret" = "your_api_secret"
    "Content-Type" = "application/json"
}

# List automations
$automations = Invoke-RestMethod -Uri "${baseUrl}/api/automations" -Headers $headers
Write-Output "Automations: $($automations.Count)"

# Create an automation
$body = @{
    name  = "Daily digest"
    nodes = @(
        @{ id = "t1"; type = "trigger.schedule"; data = @{ intervalMs = 86400000 } },
        @{ id = "m1"; type = "model"; data = @{ prompt = "Summarize the day." } }
    )
    edges = @(@{ source = "t1"; target = "m1" })
} | ConvertTo-Json -Depth 6
$response = Invoke-RestMethod -Uri "${baseUrl}/api/automations" -Method Post -Headers $headers -Body $body
Write-Output "Created automation: $($response.id)"`,
                javascript: `// List automations — Bearer Token Authentication
fetch('${baseUrl}/api/automations', {
  headers: { 'Authorization': 'Bearer your_bearer_token' }
})
.then(res => res.json())
.then(automations => console.log(\`Automations: \${automations.length}\`));

// OR API Key + Secret Authentication
fetch('${baseUrl}/api/automations', {
  headers: {
    'X-API-Key': 'your_api_key',
    'X-API-Secret': 'your_api_secret'
  }
})
.then(res => res.json())
.then(automations => console.log(\`Automations: \${automations.length}\`));

// Create an automation
fetch('${baseUrl}/api/automations', {
  method: 'POST',
  headers: {
    'Authorization': 'Bearer your_bearer_token',
    'Content-Type': 'application/json'
  },
  body: JSON.stringify({
    name: 'Daily digest',
    nodes: [
      { id: 't1', type: 'trigger.schedule', data: { intervalMs: 86400000 } },
      { id: 'm1', type: 'model', data: { prompt: 'Summarize the day.' } }
    ],
    edges: [{ source: 't1', target: 'm1' }]
  })
})
.then(res => res.json())
.then(result => console.log('Created automation:', result.id));`
            },
            '/api/automations/:id/run-sync': {
                curl: `# Run an automation and get the final JSON result (non-SSE).
# Use /api/automations/:id/run for an SSE live-frame stream instead.
# Requires the \`automation\` permission.

# Bearer Token Authentication
curl -k -X POST ${baseUrl}/api/automations/your_automation_id/run-sync \\
  -H "Authorization: Bearer your_bearer_token" \\
  -H "Content-Type: application/json" \\
  -d '{ "input": { "text": "optional run input" } }'

# OR API Key + Secret Authentication
curl -k -X POST ${baseUrl}/api/automations/your_automation_id/run-sync \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret" \\
  -H "Content-Type: application/json" \\
  -d '{ "input": { "text": "optional run input" } }'`,
                python: `import requests

# Bearer Token Authentication
response = requests.post(
    '${baseUrl}/api/automations/your_automation_id/run-sync',
    headers={
        'Authorization': 'Bearer your_bearer_token',
        'Content-Type': 'application/json'
    },
    json={'input': {'text': 'optional run input'}},
    verify=False
)

# OR API Key + Secret Authentication
response = requests.post(
    '${baseUrl}/api/automations/your_automation_id/run-sync',
    headers={
        'X-API-Key': 'your_api_key',
        'X-API-Secret': 'your_api_secret',
        'Content-Type': 'application/json'
    },
    json={'input': {'text': 'optional run input'}},
    verify=False
)
print(response.json())`,
                powershell: `# Bearer Token Authentication
$headers = @{ "Authorization" = "Bearer your_bearer_token"; "Content-Type" = "application/json" }

# OR API Key + Secret Authentication
$headers = @{
    "X-API-Key" = "your_api_key"
    "X-API-Secret" = "your_api_secret"
    "Content-Type" = "application/json"
}

$body = @{ input = @{ text = "optional run input" } } | ConvertTo-Json
$response = Invoke-RestMethod -Uri "${baseUrl}/api/automations/your_automation_id/run-sync" -Method Post -Headers $headers -Body $body
Write-Output $response`,
                javascript: `// Bearer Token Authentication
fetch('${baseUrl}/api/automations/your_automation_id/run-sync', {
  method: 'POST',
  headers: {
    'Authorization': 'Bearer your_bearer_token',
    'Content-Type': 'application/json'
  },
  body: JSON.stringify({ input: { text: 'optional run input' } })
})
.then(res => res.json())
.then(result => console.log('Run result:', result));

// OR API Key + Secret Authentication
fetch('${baseUrl}/api/automations/your_automation_id/run-sync', {
  method: 'POST',
  headers: {
    'X-API-Key': 'your_api_key',
    'X-API-Secret': 'your_api_secret',
    'Content-Type': 'application/json'
  },
  body: JSON.stringify({ input: { text: 'optional run input' } })
})
.then(res => res.json())
.then(result => console.log('Run result:', result));`
            },
            '/api/automations/build': {
                curl: `# Build a workflow from a natural-language prompt (LLM-drafted).
# Pass { "test": true } to run it once and auto-repair on failure.
# Requires the \`automation\` permission.

# Bearer Token Authentication
curl -k -X POST ${baseUrl}/api/automations/build \\
  -H "Authorization: Bearer your_bearer_token" \\
  -H "Content-Type: application/json" \\
  -d '{
    "prompt": "Every morning fetch the top HN story and send it to Telegram",
    "test": true
  }'

# OR API Key + Secret Authentication
curl -k -X POST ${baseUrl}/api/automations/build \\
  -H "X-API-Key: your_api_key" \\
  -H "X-API-Secret: your_api_secret" \\
  -H "Content-Type: application/json" \\
  -d '{
    "prompt": "Every morning fetch the top HN story and send it to Telegram"
  }'`,
                python: `import requests

# Bearer Token Authentication
response = requests.post(
    '${baseUrl}/api/automations/build',
    headers={
        'Authorization': 'Bearer your_bearer_token',
        'Content-Type': 'application/json'
    },
    json={
        'prompt': 'Every morning fetch the top HN story and send it to Telegram',
        'test': True
    },
    verify=False
)

# OR API Key + Secret Authentication
response = requests.post(
    '${baseUrl}/api/automations/build',
    headers={
        'X-API-Key': 'your_api_key',
        'X-API-Secret': 'your_api_secret',
        'Content-Type': 'application/json'
    },
    json={'prompt': 'Every morning fetch the top HN story and send it to Telegram'},
    verify=False
)
workflow = response.json()
print(f"Built automation: {workflow['id']}")`,
                powershell: `# Bearer Token Authentication
$headers = @{ "Authorization" = "Bearer your_bearer_token"; "Content-Type" = "application/json" }

# OR API Key + Secret Authentication
$headers = @{
    "X-API-Key" = "your_api_key"
    "X-API-Secret" = "your_api_secret"
    "Content-Type" = "application/json"
}

$body = @{
    prompt = "Every morning fetch the top HN story and send it to Telegram"
    test   = $true
} | ConvertTo-Json
$response = Invoke-RestMethod -Uri "${baseUrl}/api/automations/build" -Method Post -Headers $headers -Body $body
Write-Output "Built automation: $($response.id)"`,
                javascript: `// Bearer Token Authentication
fetch('${baseUrl}/api/automations/build', {
  method: 'POST',
  headers: {
    'Authorization': 'Bearer your_bearer_token',
    'Content-Type': 'application/json'
  },
  body: JSON.stringify({
    prompt: 'Every morning fetch the top HN story and send it to Telegram',
    test: true
  })
})
.then(res => res.json())
.then(workflow => console.log('Built automation:', workflow.id));

// OR API Key + Secret Authentication
fetch('${baseUrl}/api/automations/build', {
  method: 'POST',
  headers: {
    'X-API-Key': 'your_api_key',
    'X-API-Secret': 'your_api_secret',
    'Content-Type': 'application/json'
  },
  body: JSON.stringify({
    prompt: 'Every morning fetch the top HN story and send it to Telegram'
  })
})
.then(res => res.json())
.then(workflow => console.log('Built automation:', workflow.id));`
            },
            '/api/models/hf-cache': {
                curl: `# Bearer Token Authentication
# List HuggingFace cache contents (sglang downloads)
curl -k ${baseUrl}/api/models/hf-cache \\
  -H "Authorization: Bearer your_bearer_token"

# Delete one cached repo (dirName from the list response)
curl -k -X DELETE ${baseUrl}/api/models/hf-cache/models--Qwen--Qwen3-4B-Instruct-2507 \\
  -H "Authorization: Bearer your_bearer_token"`,
                python: `import requests

# Bearer Token Authentication
headers = {'Authorization': 'Bearer your_bearer_token'}

cache = requests.get('${baseUrl}/api/models/hf-cache', headers=headers, verify=False).json()
print(cache)

# Delete one cached repo (dirName from the list response)
requests.delete('${baseUrl}/api/models/hf-cache/models--Qwen--Qwen3-4B-Instruct-2507', headers=headers, verify=False)`,
                powershell: `$headers = @{
    "Authorization" = "Bearer your_bearer_token"
}
$cache = Invoke-RestMethod -Uri "${baseUrl}/api/models/hf-cache" -Headers $headers
$cache | ConvertTo-Json -Depth 5

# Delete one cached repo
Invoke-RestMethod -Uri "${baseUrl}/api/models/hf-cache/models--Qwen--Qwen3-4B-Instruct-2507" -Method Delete -Headers $headers`,
                javascript: `// Bearer Token Authentication
const headers = { 'Authorization': 'Bearer your_bearer_token' };

const cache = await fetch('${baseUrl}/api/models/hf-cache', { headers }).then(r => r.json());
console.log(cache);

// Delete one cached repo (dirName from the list response)
await fetch('${baseUrl}/api/models/hf-cache/models--Qwen--Qwen3-4B-Instruct-2507', { method: 'DELETE', headers });`
            },
            '/api/huggingface/repo-size/:owner/:repo': {
                curl: `# Bearer Token Authentication
# Total size of an HF repo — pre-download disk check
curl -k ${baseUrl}/api/huggingface/repo-size/Qwen/Qwen3-4B-Instruct-2507 \\
  -H "Authorization: Bearer your_bearer_token"`,
                python: `import requests

# Bearer Token Authentication
response = requests.get(
    '${baseUrl}/api/huggingface/repo-size/Qwen/Qwen3-4B-Instruct-2507',
    headers={'Authorization': 'Bearer your_bearer_token'},
    verify=False
)
print(response.json())`,
                powershell: `$headers = @{
    "Authorization" = "Bearer your_bearer_token"
}
Invoke-RestMethod -Uri "${baseUrl}/api/huggingface/repo-size/Qwen/Qwen3-4B-Instruct-2507" -Headers $headers`,
                javascript: `// Bearer Token Authentication
const headers = { 'Authorization': 'Bearer your_bearer_token' };

const size = await fetch('${baseUrl}/api/huggingface/repo-size/Qwen/Qwen3-4B-Instruct-2507', { headers }).then(r => r.json());
console.log(size);`
            },
            '/api/system-settings': {
                curl: `# Bearer Token Authentication
# Admin only. Read server-wide settings
curl -k ${baseUrl}/api/system-settings \\
  -H "Authorization: Bearer your_bearer_token"

# Relax private-network SSRF blocking (cloud-metadata IPs stay blocked regardless)
curl -k -X PUT ${baseUrl}/api/system-settings \\
  -H "Authorization: Bearer your_bearer_token" \\
  -H "Content-Type: application/json" \\
  -d '{ "allowInternalNetwork": true }'`,
                python: `import requests

# Bearer Token Authentication (admin only)
headers = {'Authorization': 'Bearer your_bearer_token'}

settings = requests.get('${baseUrl}/api/system-settings', headers=headers, verify=False).json()

requests.put(
    '${baseUrl}/api/system-settings',
    headers={**headers, 'Content-Type': 'application/json'},
    json={'allowInternalNetwork': True},
    verify=False
)`,
                powershell: `$headers = @{
    "Authorization" = "Bearer your_bearer_token"
}
$settings = Invoke-RestMethod -Uri "${baseUrl}/api/system-settings" -Headers $headers

$body = @{ allowInternalNetwork = $true } | ConvertTo-Json
Invoke-RestMethod -Uri "${baseUrl}/api/system-settings" -Method Put -Headers $headers -Body $body -ContentType "application/json"`,
                javascript: `// Bearer Token Authentication (admin only)
const headers = { 'Authorization': 'Bearer your_bearer_token', 'Content-Type': 'application/json' };

const settings = await fetch('${baseUrl}/api/system-settings', { headers }).then(r => r.json());

await fetch('${baseUrl}/api/system-settings', {
  method: 'PUT',
  headers,
  body: JSON.stringify({ allowInternalNetwork: true })
});`
            },
            '/api/agent-workspaces': {
                curl: `# Bearer Token Authentication
# List sandbox workspaces (agents + webchat sessions; admins see all users')
curl -k ${baseUrl}/api/agent-workspaces \\
  -H "Authorization: Bearer your_bearer_token"

# Delete one workspace (owner + bucket from the list response)
curl -k -X DELETE ${baseUrl}/api/agent-workspaces/OWNER/BUCKET \\
  -H "Authorization: Bearer your_bearer_token"

# Clear ALL workspaces you can manage (admins: every user's)
curl -k -X DELETE ${baseUrl}/api/agent-workspaces \\
  -H "Authorization: Bearer your_bearer_token"`,
                python: `import requests

# Bearer Token Authentication
headers = {'Authorization': 'Bearer your_bearer_token'}

workspaces = requests.get('${baseUrl}/api/agent-workspaces', headers=headers, verify=False).json()
print(workspaces)

# Delete one workspace (owner + bucket from the list response)
requests.delete('${baseUrl}/api/agent-workspaces/OWNER/BUCKET', headers=headers, verify=False)

# Clear ALL workspaces you can manage (admins: every user's)
requests.delete('${baseUrl}/api/agent-workspaces', headers=headers, verify=False)`,
                powershell: `$headers = @{
    "Authorization" = "Bearer your_bearer_token"
}
$workspaces = Invoke-RestMethod -Uri "${baseUrl}/api/agent-workspaces" -Headers $headers
$workspaces | ConvertTo-Json -Depth 5

# Delete one workspace
Invoke-RestMethod -Uri "${baseUrl}/api/agent-workspaces/OWNER/BUCKET" -Method Delete -Headers $headers

# Clear ALL workspaces you can manage (admins: every user's)
Invoke-RestMethod -Uri "${baseUrl}/api/agent-workspaces" -Method Delete -Headers $headers`,
                javascript: `// Bearer Token Authentication
const headers = { 'Authorization': 'Bearer your_bearer_token' };

const workspaces = await fetch('${baseUrl}/api/agent-workspaces', { headers }).then(r => r.json());
console.log(workspaces);

// Delete one workspace (owner + bucket from the list response)
await fetch('${baseUrl}/api/agent-workspaces/OWNER/BUCKET', { method: 'DELETE', headers });

// Clear ALL workspaces you can manage (admins: every user's)
await fetch('${baseUrl}/api/agent-workspaces', { method: 'DELETE', headers });`
            },
            '/api/agent-workspaces/file': {
                curl: `# Bearer Token Authentication
# API-key / bearer callers only — reads and writes the caller's own agent workspace.
# Download a workspace file to the local machine
curl -k "${baseUrl}/api/agent-workspaces/file?path=artifacts/report.pdf" \\
  -H "Authorization: Bearer your_bearer_token" \\
  -o report.pdf

# Upload a local file into the workspace (raw bytes, max 1GB)
curl -k -X POST "${baseUrl}/api/agent-workspaces/file?path=uploads/data.csv" \\
  -H "Authorization: Bearer your_bearer_token" \\
  -H "Content-Type: application/octet-stream" \\
  --data-binary @data.csv`,
                python: `import requests

# Bearer Token Authentication (API-key / bearer callers only)
headers = {'Authorization': 'Bearer your_bearer_token'}

# Download a workspace file
r = requests.get('${baseUrl}/api/agent-workspaces/file', params={'path': 'artifacts/report.pdf'}, headers=headers, verify=False)
open('report.pdf', 'wb').write(r.content)

# Upload a local file into the workspace (raw bytes, max 1GB)
with open('data.csv', 'rb') as f:
    requests.post(
        '${baseUrl}/api/agent-workspaces/file?path=uploads/data.csv',
        headers={**headers, 'Content-Type': 'application/octet-stream'},
        data=f.read(),
        verify=False
    )`,
                powershell: `$headers = @{
    "Authorization" = "Bearer your_bearer_token"
}
# Download a workspace file
Invoke-WebRequest -Uri "${baseUrl}/api/agent-workspaces/file?path=artifacts/report.pdf" -Headers $headers -OutFile report.pdf

# Upload a local file into the workspace (raw bytes, max 1GB)
Invoke-RestMethod -Uri "${baseUrl}/api/agent-workspaces/file?path=uploads/data.csv" -Method Post -Headers $headers -InFile data.csv -ContentType "application/octet-stream"`,
                javascript: `// Bearer Token Authentication (API-key / bearer callers only)
const headers = { 'Authorization': 'Bearer your_bearer_token' };

// Download a workspace file
const bytes = await fetch('${baseUrl}/api/agent-workspaces/file?path=artifacts/report.pdf', { headers })
  .then(r => r.arrayBuffer());

// Upload a file into the workspace (raw bytes, max 1GB)
await fetch('${baseUrl}/api/agent-workspaces/file?path=uploads/data.csv', {
  method: 'POST',
  headers: { ...headers, 'Content-Type': 'application/octet-stream' },
  body: fileBytes  // Buffer / Blob / ArrayBuffer
});`
            },
            '/api/automations/:id/run': {
                curl: `# Bearer Token Authentication
# Run a workflow with live SSE frames (node start/finish, edges, final output).
# Needs the "automation" permission. Use run-sync for a single JSON response.
curl -k -N -X POST ${baseUrl}/api/automations/AUTOMATION_ID/run \\
  -H "Authorization: Bearer your_bearer_token" \\
  -H "Content-Type: application/json" \\
  -d '{ "input": { "text": "optional input for the trigger" } }'`,
                python: `import requests, json

# Bearer Token Authentication — live SSE frames
response = requests.post(
    '${baseUrl}/api/automations/AUTOMATION_ID/run',
    headers={
        'Authorization': 'Bearer your_bearer_token',
        'Content-Type': 'application/json'
    },
    json={'input': {'text': 'optional input for the trigger'}},
    stream=True,
    verify=False
)
for line in response.iter_lines():
    if line.startswith(b'data: '):
        print(json.loads(line[6:]))`,
                powershell: `# PowerShell buffers SSE — prefer run-sync for scripting:
$headers = @{
    "Authorization" = "Bearer your_bearer_token"
}
$body = @{ input = @{ text = "optional input for the trigger" } } | ConvertTo-Json -Depth 3
Invoke-RestMethod -Uri "${baseUrl}/api/automations/AUTOMATION_ID/run-sync" -Method Post -Headers $headers -Body $body -ContentType "application/json"`,
                javascript: `// Bearer Token Authentication — live SSE frames
const headers = { 'Authorization': 'Bearer your_bearer_token', 'Content-Type': 'application/json' };

const resp = await fetch('${baseUrl}/api/automations/AUTOMATION_ID/run', {
  method: 'POST',
  headers,
  body: JSON.stringify({ input: { text: 'optional input for the trigger' } })
});
const reader = resp.body.getReader();
const decoder = new TextDecoder();
while (true) {
  const { done, value } = await reader.read();
  if (done) break;
  console.log(decoder.decode(value));  // "data: {...}" SSE frames
}`
            },
            '/api/automations/:id/edit': {
                curl: `# Bearer Token Authentication
# Edit a workflow with an LLM — returns { proposed, diff, summary, changelog, notes, noChange }.
# The model returns a short list of changes that are applied to the stored workflow,
# so untouched steps and saved credentials stay as they are.
# Optional: "base": {name, nodes, edges} to edit an unsaved or previewed version,
# "test": true to run it and let the model fix problems first.
# Preview only: nothing is saved until you PUT the proposed graph back.
curl -k -X POST ${baseUrl}/api/automations/AUTOMATION_ID/edit \\
  -H "Authorization: Bearer your_bearer_token" \\
  -H "Content-Type: application/json" \\
  -d '{ "prompt": "Also send the summary to Slack when new items are found" }'`,
                python: `import requests

# Bearer Token Authentication — preview only (save by PUTting the proposed graph)
response = requests.post(
    '${baseUrl}/api/automations/AUTOMATION_ID/edit',
    headers={
        'Authorization': 'Bearer your_bearer_token',
        'Content-Type': 'application/json'
    },
    json={'prompt': 'Also send the summary to Slack when new items are found'},
    verify=False
)
result = response.json()
print(result['summary'])
print(result['diff'])`,
                powershell: `$headers = @{
    "Authorization" = "Bearer your_bearer_token"
}
$body = @{ prompt = "Also send the summary to Slack when new items are found" } | ConvertTo-Json

$resp = Invoke-RestMethod -Uri "${baseUrl}/api/automations/AUTOMATION_ID/edit" -Method Post -Headers $headers -Body $body -ContentType "application/json"
$resp.summary
$resp.diff | ConvertTo-Json -Depth 10`,
                javascript: `// Bearer Token Authentication — preview only (save by PUTting the proposed graph)
const headers = { 'Authorization': 'Bearer your_bearer_token', 'Content-Type': 'application/json' };

const resp = await fetch('${baseUrl}/api/automations/AUTOMATION_ID/edit', {
  method: 'POST',
  headers,
  body: JSON.stringify({ prompt: 'Also send the summary to Slack when new items are found' })
}).then(r => r.json());
console.log(resp.summary, resp.diff);`
            },
            '/api/automations/:id/test': {
                curl: `# Bearer Token Authentication
# Test-run a saved automation; the LLM repairs non-config failures.
# Returns a structured testReport; a repair is saved unless you pass "apply": false.
curl -k -X POST ${baseUrl}/api/automations/AUTOMATION_ID/test \\
  -H "Authorization: Bearer your_bearer_token" \\
  -H "Content-Type: application/json" \\
  -d '{ "apply": false }'`,
                python: `import requests

# Bearer Token Authentication
response = requests.post(
    '${baseUrl}/api/automations/AUTOMATION_ID/test',
    headers={
        'Authorization': 'Bearer your_bearer_token',
        'Content-Type': 'application/json'
    },
    json={'apply': False},
    verify=False
)
report = response.json().get('testReport', response.json())
print(report)`,
                powershell: `$headers = @{
    "Authorization" = "Bearer your_bearer_token"
}
$body = @{ apply = $false } | ConvertTo-Json

$resp = Invoke-RestMethod -Uri "${baseUrl}/api/automations/AUTOMATION_ID/test" -Method Post -Headers $headers -Body $body -ContentType "application/json"
$resp | ConvertTo-Json -Depth 10`,
                javascript: `// Bearer Token Authentication
const headers = { 'Authorization': 'Bearer your_bearer_token', 'Content-Type': 'application/json' };

const resp = await fetch('${baseUrl}/api/automations/AUTOMATION_ID/test', {
  method: 'POST',
  headers,
  body: JSON.stringify({ apply: false })
}).then(r => r.json());
console.log(resp.testReport || resp);`
            },
            '/api/automations/:id/runs': {
                curl: `# Bearer Token Authentication
# Run history for one automation (newest first)
curl -k ${baseUrl}/api/automations/AUTOMATION_ID/runs \\
  -H "Authorization: Bearer your_bearer_token"

# One run with per-node outputs
curl -k ${baseUrl}/api/automations/runs/RUN_ID \\
  -H "Authorization: Bearer your_bearer_token"`,
                python: `import requests

# Bearer Token Authentication
headers = {'Authorization': 'Bearer your_bearer_token'}

runs = requests.get('${baseUrl}/api/automations/AUTOMATION_ID/runs', headers=headers, verify=False).json()

# One run with per-node outputs
run = requests.get('${baseUrl}/api/automations/runs/RUN_ID', headers=headers, verify=False).json()
print(run)`,
                powershell: `$headers = @{
    "Authorization" = "Bearer your_bearer_token"
}
$runs = Invoke-RestMethod -Uri "${baseUrl}/api/automations/AUTOMATION_ID/runs" -Headers $headers
$runs | ConvertTo-Json -Depth 5

# One run with per-node outputs
Invoke-RestMethod -Uri "${baseUrl}/api/automations/runs/RUN_ID" -Headers $headers | ConvertTo-Json -Depth 10`,
                javascript: `// Bearer Token Authentication
const headers = { 'Authorization': 'Bearer your_bearer_token' };

const runs = await fetch('${baseUrl}/api/automations/AUTOMATION_ID/runs', { headers }).then(r => r.json());

// One run with per-node outputs
const run = await fetch('${baseUrl}/api/automations/runs/RUN_ID', { headers }).then(r => r.json());
console.log(run);`
            },
            '/api/automations/:id/webhook-token': {
                curl: `# Bearer Token Authentication
# Mint (or rotate) the public webhook token for an automation.
# Send the returned token as X-Webhook-Token to POST ${baseUrl}/api/automations/webhook
curl -k -X POST ${baseUrl}/api/automations/AUTOMATION_ID/webhook-token \\
  -H "Authorization: Bearer your_bearer_token"`,
                python: `import requests

# Bearer Token Authentication
response = requests.post(
    '${baseUrl}/api/automations/AUTOMATION_ID/webhook-token',
    headers={'Authorization': 'Bearer your_bearer_token'},
    verify=False
)
print(response.json())  # { token, url, header, legacyUrl }`,
                powershell: `$headers = @{
    "Authorization" = "Bearer your_bearer_token"
}
Invoke-RestMethod -Uri "${baseUrl}/api/automations/AUTOMATION_ID/webhook-token" -Method Post -Headers $headers`,
                javascript: `// Bearer Token Authentication
const headers = { 'Authorization': 'Bearer your_bearer_token' };

const resp = await fetch('${baseUrl}/api/automations/AUTOMATION_ID/webhook-token', {
  method: 'POST',
  headers
}).then(r => r.json());
console.log(resp);  // { token, url, header, legacyUrl }`
            },
            '/api/automations/webhook/:token': {
                curl: `# Public endpoint — no auth header. The token (minted via
# POST /api/automations/:id/webhook-token) gates access; the workflow
# runs as its owner; the trigger input is { body, query, receivedAt }
# (read fields as {{input.body.<field>}}). Needs an enabled workflow with a
# trigger.webhook node. Returns 202. Senders that cannot set headers may use
# POST /api/automations/webhook/WEBHOOK_TOKEN (the token then shows up in logs).
curl -k -X POST ${baseUrl}/api/automations/webhook \\
  -H "X-Webhook-Token: WEBHOOK_TOKEN" \\
  -H "Content-Type: application/json" \\
  -d '{ "event": "deploy-finished", "status": "ok" }'`,
                python: `import requests

# Public endpoint — no auth header; the token gates access
requests.post(
    '${baseUrl}/api/automations/webhook',
    headers={'X-Webhook-Token': 'WEBHOOK_TOKEN'},
    json={'event': 'deploy-finished', 'status': 'ok'},
    verify=False
)  # 202 Accepted — runs in the background`,
                powershell: `# Public endpoint — no auth header; the token gates access
$body = @{ event = "deploy-finished"; status = "ok" } | ConvertTo-Json
Invoke-RestMethod -Uri "${baseUrl}/api/automations/webhook" -Method Post -Headers @{ "X-Webhook-Token" = "WEBHOOK_TOKEN" } -Body $body -ContentType "application/json"`,
                javascript: `// Public endpoint — no auth header; the token gates access
await fetch('${baseUrl}/api/automations/webhook', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'X-Webhook-Token': 'WEBHOOK_TOKEN' },
  body: JSON.stringify({ event: 'deploy-finished', status: 'ok' })
});  // 202 Accepted — runs in the background`
            },
            '/api/chips/build': {
                curl: `# Bearer Token Authentication
# Draft a custom node-setting chip from a plain-language prompt (LLM-assisted)
curl -k -X POST ${baseUrl}/api/chips/build \\
  -H "Authorization: Bearer your_bearer_token" \\
  -H "Content-Type: application/json" \\
  -d '{ "prompt": "A chip that limits results to the last 24 hours" }'`,
                python: `import requests

# Bearer Token Authentication
response = requests.post(
    '${baseUrl}/api/chips/build',
    headers={
        'Authorization': 'Bearer your_bearer_token',
        'Content-Type': 'application/json'
    },
    json={'prompt': 'A chip that limits results to the last 24 hours'},
    verify=False
)
print(response.json())`,
                powershell: `$headers = @{
    "Authorization" = "Bearer your_bearer_token"
}
$body = @{ prompt = "A chip that limits results to the last 24 hours" } | ConvertTo-Json

Invoke-RestMethod -Uri "${baseUrl}/api/chips/build" -Method Post -Headers $headers -Body $body -ContentType "application/json"`,
                javascript: `// Bearer Token Authentication
const headers = { 'Authorization': 'Bearer your_bearer_token', 'Content-Type': 'application/json' };

const chip = await fetch('${baseUrl}/api/chips/build', {
  method: 'POST',
  headers,
  body: JSON.stringify({ prompt: 'A chip that limits results to the last 24 hours' })
}).then(r => r.json());
console.log(chip);`
            }
        };

        // ── Generic snippet generator ───────────────────────────────────────
        // Every endpoint in the picker must produce runnable code. Endpoints
        // without a hand-written example above are described here as
        // {method, path, body} and rendered in all four languages. Snippets
        // emit Bearer auth only — the auth filter below rewrites them for
        // API Key + Secret, so there is no second block to keep in sync.
        const GENERIC_SPECS = {
            // Agents
            '/api/agents/create':               { method: 'POST',   path: '/api/agents', body: { name: 'My Agent', description: 'What this agent does', modelName: 'loaded-model-name', systemPrompt: 'You are a helpful agent.', skills: ['grep_code'] } },
            '/api/agents/:id':                  { method: 'GET',    path: '/api/agents/agent_id' },
            '/api/agents/:id/update':           { method: 'PUT',    path: '/api/agents/agent_id', body: { name: 'Renamed Agent', skills: ['grep_code', 'read_file'] } },
            '/api/agents/:id/delete':           { method: 'DELETE', path: '/api/agents/agent_id' },
            '/api/agents/:id/regenerate-key':   { method: 'POST',   path: '/api/agents/agent_id/regenerate-key', note: 'Returns { apiKey } — a new agent key; the old one stops working immediately' },
            // API keys (admin)
            '/api/api-keys/create':             { method: 'POST',   path: '/api/api-keys', body: { name: 'omp terminal agent', permissions: ['query', 'agents'], bearerOnly: true }, note: 'bearerOnly:true is required for omp and any Authorization: Bearer caller' },
            '/api/api-keys/:id':                { method: 'PUT',    path: '/api/api-keys/key_id', body: { name: 'Renamed key', permissions: ['query'] } },
            '/api/api-keys/:id/delete':         { method: 'DELETE', path: '/api/api-keys/key_id' },
            '/api/api-keys/:id/revoke':         { method: 'POST',   path: '/api/api-keys/key_id/revoke' },
            '/api/api-keys/:id/stats':          { method: 'GET',    path: '/api/api-keys/key_id/stats' },
            '/api/api-keys/:id/clear-usage':    { method: 'POST',   path: '/api/api-keys/key_id/clear-usage' },
            // Skills
            '/api/skills/create':               { method: 'POST',   path: '/api/skills', body: { name: 'my_skill', type: 'function', description: 'What it does', parameters: { text: 'string' }, code: 'def execute(params):\n    return {"ok": True}' } },
            '/api/skills/:id':                  { method: 'GET',    path: '/api/skills/skill_id' },
            '/api/skills/:id/update':           { method: 'PUT',    path: '/api/skills/skill_id', body: { description: 'Updated description', enabled: true } },
            '/api/skills/:id/delete':           { method: 'DELETE', path: '/api/skills/skill_id' },
            '/api/markdown-skills/create':      { method: 'POST',   path: '/api/markdown-skills', body: { name: 'incident-runbook', description: 'Steps for handling an incident', body: '# Runbook\n\nSteps the model should follow.' } },
            '/api/markdown-skills/:id/update':  { method: 'PUT',    path: '/api/markdown-skills/skill_id', body: { body: '# Updated runbook' } },
            '/api/markdown-skills/:id/delete':  { method: 'DELETE', path: '/api/markdown-skills/skill_id' },
            // Tasks
            '/api/tasks/create':                { method: 'POST',   path: '/api/tasks', body: { agentId: 'agent_id', description: 'Summarize today activity', priority: 'medium' } },
            '/api/tasks/:id':                   { method: 'GET',    path: '/api/tasks/task_id' },
            '/api/tasks/:id/update':            { method: 'PUT',    path: '/api/tasks/task_id', body: { status: 'completed', result: 'Report sent' } },
            '/api/tasks/:id/delete':            { method: 'DELETE', path: '/api/tasks/task_id' },
            // Automations
            '/api/automations/:id':             { method: 'GET',    path: '/api/automations/workflow_id' },
            '/api/automations/:id/update':      { method: 'PUT',    path: '/api/automations/workflow_id', body: { name: 'Renamed workflow' }, note: 'Fields you send replace the stored ones — sending nodes/edges replaces the whole graph' },
            '/api/automations/:id/delete':      { method: 'DELETE', path: '/api/automations/workflow_id' },
            '/api/automations/:id/enable':      { method: 'POST',   path: '/api/automations/workflow_id/enable', body: { enabled: true } },
            '/api/automations/:id/archive':     { method: 'POST',   path: '/api/automations/workflow_id/archive', body: { archived: true } },
            '/api/automations/events':          { method: 'GET',    path: '/api/automations/events', note: 'SSE stream of live run frames for the calling user' },
            '/api/automations/runs/:runId':     { method: 'GET',    path: '/api/automations/runs/run_id', note: 'One run with per-node status, outputs and errors' },
            '/api/automations/runs/:runId/stop':{ method: 'POST',   path: '/api/automations/runs/run_id/stop', note: 'Aborts a run that is still executing' },
            '/api/automations/runs/:runId/artifacts/:name': { method: 'GET', path: '/api/automations/runs/run_id/artifacts/report.pdf', note: 'Raw bytes of a file the run produced' },
            // Node types + chips (automation palette)
            '/api/node-types/:id':              { method: 'GET',    path: '/api/node-types/type_id' },
            '/api/node-types/:id/update':       { method: 'PUT',    path: '/api/node-types/type_id', body: { name: 'Renamed node' } },
            '/api/node-types/:id/delete':       { method: 'DELETE', path: '/api/node-types/type_id' },
            '/api/node-types/builtin':          { method: 'GET',    path: '/api/node-types/builtin', note: 'The built-in palette (triggers, gates, tools, delivery)' },
            '/api/node-types/build':            { method: 'POST',   path: '/api/node-types/build', body: { prompt: 'A node that posts a message to Discord' } },
            '/api/chips/:id/update':            { method: 'PUT',    path: '/api/chips/chip_id', body: { label: 'Last 24 hours' } },
            '/api/chips/:id/delete':            { method: 'DELETE', path: '/api/chips/chip_id' },
            '/api/chips/kinds':                 { method: 'GET',    path: '/api/chips/kinds', note: 'Node kinds a chip can target (values for appliesTo)' },
            // Memory, models, workspaces, settings
            '/api/memories/create':             { method: 'POST',   path: '/api/memories', body: { theme: 'research', notes: 'Cite primary sources and give publication dates.' }, note: 'Set your guidance for one theme (security, data-analysis, media, documents, automation, coding, research, general). Max 1500 chars' },
            '/api/memories/:id/get':            { method: 'GET',    path: '/api/memories/memory_id', note: 'One theme memory: playbook, proven approach, lessons, avoid list, stats, recent tasks' },
            '/api/memories/recall':             { method: 'POST',   path: '/api/memories/recall', body: { text: 'Compare the latest Node.js and Deno releases' }, note: 'Preview what the model would be handed for this ask: the detected theme + its memory block (nothing is recorded)' },
            '/api/memories/stats': { method: 'GET',    path: '/api/memories/stats?range=30d', note: 'range: 24h | 7d | 30d | 90d | 1y (omit for all time). Returns counters, findings, impact, learningCurve, responseTime, weekly series and self-correction state' },
            '/api/memories/stats/stream': { method: 'GET',    path: '/api/memories/stats/stream', note: 'Server-Sent Events: one frame per recorded task, playbook rewrite, correction or self-correction step (keep the connection open)' },
            '/api/memories/episodes': { method: 'GET',    path: '/api/memories/episodes?theme=research&limit=50', note: 'Archived past tasks behind similar-task recall; theme is optional' },
            '/api/memories/self-correct': { method: 'POST',   path: '/api/memories/self-correct', note: 'Runs the self-correction check now. Returns { success, ran, ... } with what it changed, if anything' },
            '/api/models/hf-cache/:dirName':    { method: 'DELETE', path: '/api/models/hf-cache/models--owner--repo', note: 'Frees disk by deleting one cached Hugging Face repo' },
            '/api/agent-workspaces/:owner/:bucket': { method: 'DELETE', path: '/api/agent-workspaces/user_id/agent-key_id' },
            '/api/agent-workspaces/inventory':  { method: 'GET',    path: '/api/agent-workspaces/inventory', note: 'File inventory of the calling API key sandbox workspace' },
            '/api/system-settings/public':      { method: 'GET',    path: '/api/system-settings/public', note: 'Non-admin subset any signed-in user may read' },
            // Files, models, downloads
            '/api/agent/file/list':             { method: 'POST',   path: '/api/agent/file/list', body: { dirPath: '/models/.modelserver/agents/sandbox' }, note: 'Needs the agents permission and allowFileRead. Returns { path, files:[{name,isDirectory,isFile}] }. Allowed roots: /models, /data, the app directory, $HOME' },
            '/api/agent/file/move':             { method: 'POST',   path: '/api/agent/file/move', body: { sourcePath: '/models/.modelserver/agents/sandbox/old.txt', destPath: '/models/.modelserver/agents/sandbox/new.txt' }, note: 'Moves or renames a file. Needs the agents permission AND allowFileWrite. Use absolute paths' },
            '/api/huggingface/search':          { method: 'GET',    path: '/api/huggingface/search?query=llama%207b&format=gguf&sortBy=downloads', note: 'Params: query, format (gguf default; safetensors, awq, gptq, fp8, bnb, nvfp4, compressed-tensors, any), sortBy (downloads, likes, trending, newest, params, …), minSize / maxSize (billions of params), engine (any, ready, llamacpp, sglang, vllm, strata)' },
            '/api/huggingface/files/:owner/:repo': { method: 'GET', path: '/api/huggingface/files/owner/repo', note: 'The repo\'s .gguf files as [{ rfilename }]; sizes come from /api/huggingface/repo-size/:owner/:repo. A Strata repo returns its .strata builds as [{ rfilename, size, strata: { label, fit, recommended, totalBytes, files } }]; pulling one fetches every file in the set' },
            '/api/model-configs/:modelName':    { method: 'GET',    path: '/api/model-configs/model_name', note: 'Returns { modelName, config, exists } — settings sit under config (contextSize, nGpuLayers, …)' },
            '/api/model-configs/:modelName/update': { method: 'PUT', path: '/api/model-configs/model_name', body: { config: { contextSize: 8192, nGpuLayers: -1 } }, note: 'The body must be { config: {...} }; it REPLACES the stored config' },
            '/api/models/load-hf':              { method: 'POST',   path: '/api/models/load-hf', body: { repoId: 'Qwen/Qwen3-4B-Instruct-2507', maxModelLen: 32768, memFractionStatic: 0.88, gpuDevices: [0] }, note: 'Loads a Hugging Face repo — sglang by default; engine: "vllm" or "auto" (the engine router picks between sglang and vLLM). Settings are top-level fields: maxModelLen, memFractionStatic, tensorParallelSize, maxRunningRequests, chunkedPrefillSize, kvCacheDtype, schedulePolicy, cpuOffloadGb, gpuDevices, extraArgs' },
            '/api/downloads/:downloadId':       { method: 'DELETE', path: '/api/downloads/download_id', note: 'downloadId (a UUID) comes from GET /api/downloads; only an active download can be cancelled' },
            '/api/sglang/instances/:name/slots':{ method: 'GET',    path: '/api/sglang/instances/model_name/slots', note: 'Returns { max_sequences, note } — the configured concurrent-sequence limit. Needs the instances permission' },
            '/api/sglang/instances/:name/slots/clear': { method: 'POST', path: '/api/sglang/instances/model_name/slots/clear', note: 'sglang has no explicit KV-slot clearing: this only checks the instance answers (returns { message, note })' },
            '/api/system/reset':                { method: 'POST',   path: '/api/system/reset', body: { confirmation: 'RESET' }, note: 'DESTRUCTIVE: stops every instance AND deletes every downloaded model under /models. confirmation must be exactly "RESET"' },
            '/api/playwright/status':           { method: 'GET',    path: '/api/playwright/status', note: 'Returns { enabled, status, browserPool: { size, maxSize, inUse, available }, features }' },
            '/api/link-preview': { method: 'GET',    path: '/api/link-preview?url=https://example.com&wait=8000', note: '200 = a 640x400 JPEG (save the body), 202 = still rendering (ask again), 404 = the page could not be rendered' },
            '/api/browser-agent/shots/:runId/:file': { method: 'GET',    path: '/api/browser-agent/shots/run_id/step-1.jpg', note: 'A JPEG step screenshot from a browser_agent run; only the account that ran it can read it' },
            '/api/models/:name/load':           { method: 'POST',   path: '/api/models/model_name/load', body: { backend: 'llamacpp', contextSize: 32768, nGpuLayers: -1, flashAttention: true, cacheTypeK: 'q8_0', cacheTypeV: 'q8_0', parallelSlots: 2, specType: 'none', gpuDevices: [0, 1], compressMemory: false }, note: 'llama.cpp fields: contextSize, nGpuLayers, parallelSlots, flashAttention, cacheTypeK/V, ubatchSize, batchSize, repeatPenalty, specType (none | draft-mtp | draft-simple) + specDraftNMax, specNgram, splitMode (layer | tensor), backendSampling, gpuDevices, … backend: "auto" lets the engine router pick. For sglang send backend: "sglang" with maxModelLen / memFractionStatic / tensorParallelSize / maxRunningRequests. Returns { message, backend, containerId, port, containerName }' },
            '/api/system/optimal-settings':     { method: 'POST',   path: '/api/system/optimal-settings', body: { modelFileSize: 4000000000, backend: 'llamacpp', gpuDevices: [0] }, note: 'modelFileSize (bytes) is required; results are under settings (contextSize, nGpuLayers, …); omit backend for sglang settings' },
            '/api/tasks':                       { method: 'GET',    path: '/api/tasks', note: 'Agent tasks: [{ id, agentId, description, status, priority, … }]' },
            '/api/agent/file/read':             { method: 'POST',   path: '/api/agent/file/read', body: { filePath: '/data/notes.txt' }, note: 'Needs the agents permission and allowFileRead. Returns { content, path }. Allowed roots: /models, /data, the app directory, $HOME' },
            '/api/agent/file/write':            { method: 'POST',   path: '/api/agent/file/write', body: { filePath: '/data/notes.txt', content: 'Hello from the API' }, note: 'Needs the agents permission and allowFileWrite. Returns { message, path }' },
            // Conversations
            '/api/conversations/create':        { method: 'POST',   path: '/api/conversations', body: { title: 'Research notes' }, note: 'Conversations are stored per caller: an API key sees only the conversations created with that key' },
            '/api/conversations/:id/messages':  { method: 'POST',   path: '/api/conversations/conversation_id/messages', body: { messages: [{ role: 'user', content: 'Hello, how are you?' }, { role: 'assistant', content: 'Doing well — how can I help?' }] }, note: 'Saves (REPLACES) the full message list; returns { success, messageCount }' },
            // Skills + automation palette
            '/api/skills/:skillName/execute':   { method: 'POST',   path: '/api/skills/grep_code/execute', body: { pattern: 'TODO', directory: '/workspace' }, note: 'The body IS the skill\'s parameters (flat, not wrapped in "params"). Needs the agents permission' },
            '/api/chips':                       { method: 'POST',   path: '/api/chips', body: { label: 'Temperature', appliesTo: ['model'], field: 'temperature', type: 'number', default: 0.7 }, note: 'Needs the automation permission. GET the same path to list your chips' },
            '/api/node-types':                  { method: 'POST',   path: '/api/node-types', body: { name: 'My Connector', category: 'connector', baseType: 'tool', defaults: { tool: 'http_request' }, fields: ['args'] }, note: 'category: trigger | gate | connector. GET the same path to list node types' },
            '/v1/models':                       { method: 'GET',    path: '/v1/models', note: 'Every loaded model with context_window, max_concurrency and capacity { slots, busy, free }; with 2+ models an "auto" pool entry fans requests out over all of them' },
            '/v1/capacity':                     { method: 'GET',    path: '/v1/capacity', note: 'Parallel slots per loaded model: { total_slots, free_slots, pool_model: "auto", models: [{ id, slots, busy, free, context_window, tokens_per_second }] }' },
            '/v1/completions':                  { method: 'POST',   path: '/v1/completions', body: { model: 'auto', prompt: 'def fibonacci(n):', max_tokens: 128 }, note: 'OpenAI-compatible text completion (query scope); model accepts the same names as /v1/chat/completions' },
            // Chat capacity, parallel turns, continuation
            '/api/chat/capacity':               { method: 'GET',    path: '/api/chat/capacity', note: 'Per loaded model: slots, busy, free (+ running parallel turns)' },
            '/api/chat/continuation/:conversationId/delete': { method: 'DELETE', path: '/api/chat/continuation/conversation_id' },
            '/api/conversations/:id/turns':     { method: 'POST',   path: '/api/conversations/conversation_id/turns', body: { model: 'loaded-model-name', messages: [{ role: 'user', content: 'A second, unrelated question' }] }, note: 'Runs a second turn NOW on a free slot while the conversation streams (202 {jobId}); 409 {queued:true} when no slot is free or the message follows up on the reply in progress' },
            '/api/conversations/:id/turns/list':{ method: 'GET',    path: '/api/conversations/conversation_id/turns?live=1', note: 'Parallel turns of this conversation: status, content, tool chips (live=1 = in-progress text)' },
            '/api/conversations/:id/turns/:jobId': { method: 'DELETE', path: '/api/conversations/conversation_id/turns/job_id', note: 'Claim a finished parallel turn (or cancel a running one)' },
            // Two-model roles + logs
            '/api/model-roles':                 { method: 'GET',    path: '/api/model-roles', note: 'Server-default primary (fast) / secondary (strong) models + the running instances' },
            '/api/model-roles/update':          { method: 'PUT',    path: '/api/model-roles', body: { primary: 'fast-model-name', secondary: 'strong-model-name', mode: 'auto', firstPass: true, legwork: true, review: 'off', checkWorkers: false }, note: 'Admin only. mode: off | auto | always (all but easy turns); review: off | note | edit' },
            '/api/logs':                        { method: 'GET',    path: '/api/logs?since=0&limit=500', note: 'Process-log history kept server-side (what the Logs tab backfills); pass the last latestSeq as since' },
            // Downloads
            '/api/downloads/partial':           { method: 'GET',    path: '/api/downloads/partial', note: 'Models whose download was interrupted (a new pull of the same repo resumes it)' },
            '/api/models/:name/partial':        { method: 'DELETE', path: '/api/models/model_name/partial', note: 'Deletes an incomplete download; refused while it is downloading or loaded' },
            '/api/agent-workspaces/clear':      { method: 'DELETE', path: '/api/agent-workspaces', note: 'Deletes every workspace you may manage (admins: ALL users)' },
            '/api/automations/:id/runs/delete': { method: 'DELETE', path: '/api/automations/workflow_id/runs', note: 'Clears the run history of one automation' },
            // omp two-model pair
            '/api/omp/pair':                     { method: 'GET',    path: '/api/omp/pair', note: 'Whether the two-model pair is configured/active for omp, with the reason when it is not' },
            '/api/omp/summarize': { method: 'POST',   path: '/api/omp/summarize', body: { conversation: '[User]: ...\n[Assistant]: ...', mode: 'history', background: false }, note: 'Summarizes an agent conversation on the fast pair model (thinking off). mode: history | turn_prefix; previousSummary makes it an incremental update; background: true returns 409 when no spare model is free' },
            '/api/engines': { method: 'GET',    path: '/api/engines', note: 'Every engine (llama.cpp, SGLang, vLLM, Strata) with installed version, latest upstream version, running instances, plus this host\'s hardware profile' },
            '/api/engines/plan': { method: 'POST',   path: '/api/engines/plan', body: { modelName: 'Qwen3.8-27B-GGUF' }, note: 'Or { hfRepoId: "owner/repo" }. Returns the engines ranked for this model on this machine, with reasons (a measured >=15% faster engine wins)' },
            '/api/engines/instances': { method: 'GET',    path: '/api/engines/instances', note: 'Running Strata and vLLM instances (instances scope)' },
            '/api/engines/instances/:name': { method: 'DELETE', path: '/api/engines/instances/instance_name', note: 'Stops a Strata or vLLM instance (instances scope). llama.cpp / sglang instances use their own routes' },
            '/api/engines/strata/load': { method: 'POST',   path: '/api/engines/strata/load', body: { size: 'q2_0', context: 262144, parallel: 1, kv: 'q4_0' }, note: 'Starts a Strata model: size q2_0 / ud_q2_0 / abliterated_q2_0 / coder (Qwen3.8-Flash-Next) or qwen4_compact (Qwen4-35B-A3B, one GPU). Needs the Strata image (see GET /api/engines)' },
            '/api/engines/vllm/load': { method: 'POST',   path: '/api/engines/vllm/load', body: { repoId: 'Qwen/Qwen3-4B-Instruct-2507', maxModelLen: 16384, gpuMemoryUtilization: 0.9, tensorParallelSize: 1 }, note: 'Optional: gpuDevices, toolCallParser, reasoningParser. Needs the vLLM image' },
            '/api/engines/:id/install': { method: 'POST',   path: '/api/engines/vllm/install', note: 'Admin only. Pulls a published engine image (vllm, or strata on AVX2 hosts) in the background; returns 202' },
            '/api/engines/:id/enable': { method: 'PUT',    path: '/api/engines/vllm', body: { enabled: false }, note: 'Admin only. Off = update.sh, build.sh and Upgrade all leave the engine alone and the router never picks it; models can still be loaded on it by hand' },
            '/api/engines/:id/remove': { method: 'DELETE', path: '/api/engines/vllm?scope=old', note: 'Admin only. scope=old removes every image but the one in use; scope=all uninstalls the engine (refused while a model runs on it) and turns it off' },
            '/api/engines/upgrades': { method: 'GET',    path: '/api/engines/upgrades', note: 'Upgrade status of every engine: stage, progress, test verdict, rollback point, history' },
            '/api/engines/:id/releases': { method: 'GET',    path: '/api/engines/llamacpp/releases', note: 'The 12 most recent upstream releases with notes' },
            '/api/engines/:id/upgrade': { method: 'POST',   path: '/api/engines/llamacpp/upgrade', body: { version: 'v1.1.2', force: false }, note: 'Admin only. Builds or downloads the version, tests it against the current one and installs it only if it passes (force: true installs anyway). Strata: unload: true unloads the loaded model and loads it again afterwards' },
            '/api/engines/upgrade-all': { method: 'POST',   path: '/api/engines/upgrade-all', body: { force: true }, note: 'Admin only. Every installed engine that is on and has a newer release, one after the other' },
            '/api/engines/upgrade/cancel': { method: 'POST',   path: '/api/engines/upgrade/cancel', note: 'Admin only. Stops the running upgrade; the current version stays' },
            '/api/engines/:id/rollback': { method: 'POST',   path: '/api/engines/llamacpp/rollback', note: 'Admin only. Back to the version the last upgrade replaced' },
            '/api/instances/live-stats': { method: 'GET',    path: '/api/instances/live-stats', note: 'Per loaded model: decode / prompt tok/s (live while generating on llama.cpp), requests in flight, last request, cache reuse, draft acceptance, totals, uptime' },
            '/api/models/:name/ngram-table': { method: 'GET',    path: '/api/models/Qwen4-35B-A3B-GGUF/ngram-table?contextSize=196608', note: 'For models with an n-gram (PLE) table: its size and type, where auto would place it (VRAM / RAM / SSD) and the alternative table files' },
            '/api/system/web-route': { method: 'GET',    path: '/api/system/web-route', note: 'Admin only. Tor routing state: mode, Tor status and exit IP, sites sent to this host\'s IP (checkExit=1 re-checks the exit)' },
            '/api/system/web-route/clear': { method: 'POST',   path: '/api/system/web-route/clear', body: { site: 'example.com' }, note: 'Admin only. Forget that a site refuses Tor (omit site to clear all)' },
            '/api/omp/assistant/jobs':           { method: 'POST',   path: '/api/omp/assistant/jobs', body: { requests: [{ name: 'release notes', task: 'Find the latest Node.js LTS release and summarize its changes' }] }, note: 'Bearer key only; jobs run on the assistant model in the key sandbox' },
            '/api/omp/assistant/jobs/get':       { method: 'GET',    path: '/api/omp/assistant/jobs?wait=30000', note: 'Returns settled results once (peek=1 leaves them undelivered); wait = ms to wait for the first result' },
        };

        // PS 7+ ignores ServicePointManager entirely (needs -SkipCertificateCheck),
        // and on 5.1 a scriptblock validation callback runs on a thread with no
        // runspace and fails with "underlying connection was closed". So 7+
        // defaults -SkipCertificateCheck on, 5.1 installs a compiled policy.
        const psTrust = [
            '# Trust the server\'s self-signed certificate for this session',
            'if ($PSVersionTable.PSVersion.Major -ge 6) {',
            "    $PSDefaultParameterValues['Invoke-RestMethod:SkipCertificateCheck'] = $true",
            "    $PSDefaultParameterValues['Invoke-WebRequest:SkipCertificateCheck'] = $true",
            '} else {',
            '    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12',
            '    [Net.ServicePointManager]::ServerCertificateValidationCallback = $null',
            "    if (-not ('TrustAllCertsPolicy' -as [type])) { Add-Type 'using System.Net;using System.Security.Cryptography.X509Certificates;public class TrustAllCertsPolicy:ICertificatePolicy{public bool CheckValidationResult(ServicePoint servicePoint,X509Certificate certificate,WebRequest request,int problem){return true;}}' }",
            '    $prevCertPolicy = [Net.ServicePointManager]::CertificatePolicy',
            '    [Net.ServicePointManager]::CertificatePolicy = New-Object TrustAllCertsPolicy',
            '}',
        ].join('\n');
        const psRestore = [
            '# Restore normal certificate validation',
            'if ($PSVersionTable.PSVersion.Major -ge 6) {',
            "    $PSDefaultParameterValues.Remove('Invoke-RestMethod:SkipCertificateCheck')",
            "    $PSDefaultParameterValues.Remove('Invoke-WebRequest:SkipCertificateCheck')",
            '} else {',
            '    [Net.ServicePointManager]::CertificatePolicy = $prevCertPolicy',
            '}',
        ].join('\n');

        // Routes that accept ONLY a signed-in browser session: user management
        // checks req.user.role, which API keys never populate, and logout /
        // password change need a session to act on. Rendered as a login →
        // cookie flow; the CSRF check needs X-Requested-With on cookie POSTs.
        const SESSION_SPECS = {
            '/api/users':                       { method: 'GET',    path: '/api/users', note: 'Admin session only' },
            '/api/users/create':                { method: 'POST',   path: '/api/users', body: { username: 'analyst', email: 'analyst@example.com', password: 'a-strong-password', role: 'user' }, note: 'Admin session only. username, email and password (8+ chars) are required' },
            '/api/users/invite':                { method: 'POST',   path: '/api/users/invite', body: { email: 'analyst@example.com' }, note: 'Admin session only. Emails an invite link (needs SMTP configured)' },
            '/api/users/:id':                   { method: 'PUT',    path: '/api/users/user_id', body: { role: 'admin' }, note: 'Admin session only. Fields: email, role, disabled, allowedSkills' },
            '/api/users/:id/disable':           { method: 'PUT',    path: '/api/users/user_id/disable', note: 'Admin session only' },
            '/api/users/:id/enable':            { method: 'PUT',    path: '/api/users/user_id/enable', note: 'Admin session only' },
            '/api/users/:id/delete':            { method: 'DELETE', path: '/api/users/user_id', note: 'Admin session only' },
            '/api/users/:username/reset-password': { method: 'POST', path: '/api/users/analyst/reset-password', body: { newPassword: 'a-new-strong-password' }, note: 'Admin session only' },
            '/api/me/preferences':              { method: 'PUT',    path: '/api/me/preferences?app=webapp', body: { theme: 'dark' }, note: 'Session only — per-app UI preferences (app=webapp or chat); GET the same path to read them' },
            '/api/auth/logout':                 { method: 'POST',   path: '/api/auth/logout', note: 'Ends the browser session — API keys have no session to end' },
            '/api/auth/password':               { method: 'PUT',    path: '/api/auth/password', body: { currentPassword: 'your_password', newPassword: 'a-new-strong-password' }, note: 'Session only — API keys cannot change passwords. newPassword must be 8+ characters' },
        };

        const sessionSnippet = (spec, language) => {
            const url = `${baseUrl}${spec.path}`;
            const method = spec.method;
            const body = spec.body ? JSON.stringify(spec.body, null, 2) : null;
            const login = `${baseUrl}/api/auth/login`;
            if (language === 'curl') {
                const call = [`curl -k -b cookies.txt -X ${method} ${url} \\`, `  -H "X-Requested-With: XMLHttpRequest"`];
                if (body) { call[1] += ' \\'; call.push(`  -H "Content-Type: application/json" \\`, `  -d '${body}'`); }
                return `# ${spec.note}\n# 1) Sign in and keep the session cookie\ncurl -k -c cookies.txt -X POST ${login} \\\n  -H "Content-Type: application/json" \\\n  -d '{"username": "admin", "password": "your_password"}'\n\n# 2) Call the route with the cookie (X-Requested-With is required on cookie-authenticated writes)\n${call.join('\n')}`;
            }
            if (language === 'python') {
                const pyBody = body ? `, json=${body.replace(/\btrue\b/g, 'True').replace(/\bfalse\b/g, 'False').replace(/\bnull\b/g, 'None')}` : '';
                return `# ${spec.note}\nimport requests\n\ns = requests.Session()\ns.verify = False  # self-signed certificate\n\n# 1) Sign in — the session cookie is kept on the Session object\ns.post('${login}', json={'username': 'admin', 'password': 'your_password'}).raise_for_status()\n\n# 2) Call the route (X-Requested-With is required on cookie-authenticated writes)\ns.headers['X-Requested-With'] = 'XMLHttpRequest'\nresponse = s.${method.toLowerCase()}('${url}'${pyBody})\nprint(response.status_code, response.text[:500])`;
            }
            if (language === 'powershell') {
                const bodyPart = body ? `\n$body = @'\n${body}\n'@\n` : '';
                return `# ${spec.note}\n# 1) Sign in — -SessionVariable keeps the session cookie\n$login = @{ username = "admin"; password = "your_password" } | ConvertTo-Json\nInvoke-RestMethod -Uri "${login}" -Method Post -Body $login -ContentType "application/json" -SessionVariable ms | Out-Null\n${bodyPart}\n# 2) Call the route with the same session\n$response = Invoke-RestMethod -Uri "${url}" -Method ${method.charAt(0) + method.slice(1).toLowerCase()} -WebSession $ms -Headers @{ "X-Requested-With" = "XMLHttpRequest" }${body ? ' -Body $body -ContentType "application/json"' : ''}\n$response | ConvertTo-Json -Depth 5`;
            }
            return `// ${spec.note}\n// Run in the browser console of the web UI (${baseUrl}) while signed in —\n// the session cookie is sent automatically.\nfetch('${url}', {\n  method: '${method}',\n  credentials: 'include',\n  headers: {\n    'X-Requested-With': 'XMLHttpRequest'${body ? ",\n    'Content-Type': 'application/json'" : ''}\n  }${body ? `,\n  body: JSON.stringify(${body.split('\n').join('\n  ')})` : ''}\n})\n  .then(res => res.json())\n  .then(data => console.log(data))\n  .catch(err => console.error(err));`;
        };

        // requireAdmin routes: a session or an X-API-Key + X-API-Secret pair whose
        // key has the admin permission. Bearer tokens are never accepted there.
        const ADMIN_KEY_ENDPOINTS = new Set([
            '/api/api-keys', '/api/api-keys/create', '/api/api-keys/:id', '/api/api-keys/:id/revoke',
            '/api/api-keys/:id/delete', '/api/api-keys/:id/clear-usage', '/api/api-keys/:id/stats',
            '/api/system-settings', '/api/model-roles/update', '/api/system/reset',
            '/api/apps', '/api/apps/:name/start', '/api/apps/:name/stop', '/api/apps/:name/restart',
        ]);

        const genericSnippet = (spec, language) => {
            const url = `${baseUrl}${spec.path}`;
            const method = spec.method;
            const body = spec.body ? JSON.stringify(spec.body, null, 2) : null;
            const hash = spec.note ? `# ${spec.note}\n` : '';
            const slash = spec.note ? `// ${spec.note}\n` : '';

            if (language === 'curl') {
                const lines = [`curl -k -X ${method} ${baseUrl}${spec.path} \\`, `  -H "Authorization: Bearer your_bearer_token"`];
                if (body) {
                    lines[1] += ' \\';
                    lines.push(`  -H "Content-Type: application/json" \\`);
                    lines.push(`  -d '${body}'`);
                }
                return `${hash}${lines.join('\n')}`;
            }

            if (language === 'python') {
                const args = [`    '${url}'`, `    headers={\n        'Authorization': 'Bearer your_bearer_token'${body ? ",\n        'Content-Type': 'application/json'" : ''}\n    }`];
                if (body) args.push(`    json=${body.replace(/\btrue\b/g, 'True').replace(/\bfalse\b/g, 'False').replace(/\bnull\b/g, 'None').split('\n').join('\n    ')}`);
                args.push(`    verify=False  # For self-signed certificates`);
                return `${hash}import requests\n\nresponse = requests.${method.toLowerCase()}(\n${args.join(',\n')}\n)\n\nprint(response.status_code, response.text[:500])`;
            }

            if (language === 'powershell') {
                const head = `${hash}$headers = @{\n    "Authorization" = "Bearer your_bearer_token"${body ? '\n    "Content-Type" = "application/json"' : ''}\n}\n`;
                const bodyLine = body ? `\n$body = @'\n${body}\n'@\n` : '';
                const call = `\n$response = Invoke-RestMethod -Uri "${url}" -Method ${method.charAt(0) + method.slice(1).toLowerCase()} -Headers $headers${body ? ' -Body $body' : ''}\n$response | ConvertTo-Json -Depth 5`;
                return head + bodyLine + call;
            }

            // javascript
            const init = [`  method: '${method}'`, `  headers: {\n    'Authorization': 'Bearer your_bearer_token'${body ? ",\n    'Content-Type': 'application/json'" : ''}\n  }`];
            if (body) init.push(`  body: JSON.stringify(${body.split('\n').join('\n  ')})`);
            return `${slash}fetch('${url}', {\n${init.join(',\n')}\n})\n  .then(res => res.json())\n  .then(data => console.log(data))\n  .catch(err => console.error(err));`;
        };

        if (SESSION_SPECS[endpoint]) {
            const out = sessionSnippet(SESSION_SPECS[endpoint], lang);
            return lang === 'powershell' ? `${psTrust}\n\n${out}\n\n${psRestore}` : out;
        }
        const adminOnly = ADMIN_KEY_ENDPOINTS.has(endpoint);
        const authType = adminOnly ? 'apikey' : apiBuilderAuthType;

        const code = examples[endpoint]?.[lang]
            || (GENERIC_SPECS[endpoint] ? genericSnippet(GENERIC_SPECS[endpoint], lang) : null)
            || `// No specific example available for ${endpoint}
// Follow the pattern shown in similar endpoints with the appropriate HTTP method`;

        // Filter code based on selected auth type
        if (code && authType) {
            const lines = code.split('\n');
            const filteredLines = [];
            let skipUntilNextSection = false;

            for (let i = 0; i < lines.length; i++) {
                const line = lines[i];
                const lowerLine = line.toLowerCase();

                // Detect auth section markers
                const isBearerMarker = lowerLine.includes('bearer token') && (lowerLine.includes('#') || lowerLine.includes('//'));
                const isApiKeyMarker = (lowerLine.includes('api key') || lowerLine.includes('apikey')) &&
                                       (lowerLine.includes('# or') || lowerLine.includes('// or'));

                if (authType === 'bearer') {
                    // Skip API Key sections (marked with "# OR API Key" or "// OR API Key")
                    if (isApiKeyMarker) {
                        skipUntilNextSection = true;
                        continue;
                    }
                    // Stop skipping when we hit a blank line followed by actual code (not headers)
                    if (skipUntilNextSection) {
                        if (line.trim() === '' && i + 1 < lines.length) {
                            const nextLine = lines[i + 1].toLowerCase().trim();
                            const isHeaderLine = nextLine.startsWith('"') || nextLine.startsWith("'") ||
                                                nextLine === '}' || nextLine.startsWith('$headers');
                            if (!isHeaderLine && nextLine !== '') {
                                skipUntilNextSection = false;
                            }
                        }
                        continue;
                    }
                    // Remove "# Bearer Token Authentication" comment since it's the only option now
                    if (isBearerMarker) {
                        continue;
                    }
                    filteredLines.push(line);
                } else {
                    // apikey auth - Skip Bearer sections and show API Key sections
                    if (isBearerMarker && !lowerLine.includes('or')) {
                        skipUntilNextSection = true;
                        continue;
                    }
                    if (isApiKeyMarker) {
                        skipUntilNextSection = false;
                        continue; // Skip the "# OR API Key" marker line itself
                    }
                    if (skipUntilNextSection) {
                        // Stop skipping when we hit actual code after headers
                        if (line.trim() === '' && i + 1 < lines.length) {
                            const nextLine = lines[i + 1].toLowerCase().trim();
                            const isHeaderLine = nextLine.startsWith('"') || nextLine.startsWith("'") ||
                                                nextLine === '}' || nextLine.startsWith('$headers') ||
                                                nextLine.startsWith('headers') || nextLine.startsWith('{');
                            if (!isHeaderLine && nextLine !== '' && !nextLine.includes('api key') && !nextLine.includes('bearer')) {
                                skipUntilNextSection = false;
                            }
                        }
                        continue;
                    }
                    filteredLines.push(line);
                }
            }

            // Clean up leading/trailing blank lines
            let result = filteredLines.join('\n');
            result = result.replace(/^\n+/, '').replace(/\n+$/, '');

            // Post-processing pass: replace any remaining Bearer auth with API Key auth
            // This handles endpoints that only have Bearer auth (no "# OR API Key" section)
            if (authType === 'apikey') {
                // PowerShell: "Authorization" = "Bearer ..." → X-API-Key + X-API-Secret
                result = result.replace(
                    /^(\s*)"Authorization"\s*=\s*"Bearer\s+[^"]*"/gm,
                    '$1"X-API-Key" = "your_api_key"\n$1"X-API-Secret" = "your_api_secret"'
                );
                // Python/JS single quotes: 'Authorization': 'Bearer ...' → X-API-Key + X-API-Secret
                result = result.replace(
                    /^(\s*)'Authorization':\s*'Bearer\s+[^']*',?/gm,
                    "$1'X-API-Key': 'your_api_key',\n$1'X-API-Secret': 'your_api_secret',"
                );
                // Python/JS double quotes: "Authorization": "Bearer ..." (in fetch headers)
                result = result.replace(
                    /^(\s*)"Authorization":\s*"Bearer\s+[^"]*",?/gm,
                    '$1"X-API-Key": "your_api_key",\n$1"X-API-Secret": "your_api_secret",'
                );
                // curl: -H "Authorization: Bearer ..." → -H "X-API-Key: ..." + -H "X-API-Secret: ..."
                result = result.replace(
                    /^(\s*)-H\s*"Authorization:\s*Bearer\s+[^"]*"\s*\\?/gm,
                    '$1-H "X-API-Key: your_api_key" \\\n$1-H "X-API-Secret: your_api_secret" \\'
                );
                // Inline header forms the line-anchored rules above miss:
                // headers={'Authorization': 'Bearer …'}, @{ 'Authorization' = 'Bearer …'; … },
                // and a curl -H in the middle of a line.
                result = result.replace(
                    /(['"])Authorization\1(\s*[:=]\s*)(['"])Bearer [^'"]*\3/g,
                    (m, q, sep, q2) => `${q}X-API-Key${q}${sep}${q2}your_api_key${q2}${sep.includes('=') ? ';' : ','} ${q}X-API-Secret${q}${sep}${q2}your_api_secret${q2}`
                );
                result = result.replace(/-H "Authorization: Bearer [^"]*"/g, '-H "X-API-Key: your_api_key" -H "X-API-Secret: your_api_secret"');
                // Remove leftover "# Bearer Token Authentication" comments
                result = result.replace(/^[ \t]*#\s*Bearer Token Authentication\s*\n?/gm, '');
                result = result.replace(/^[ \t]*\/\/\s*Bearer Token Authentication\s*\n?/gm, '');
            }

            // PowerShell: Add SSL certificate bypass for self-signed certs
            if (apiBuilderLang === 'powershell') {
                result = psTrust + '\n\n' + result + '\n\n' + psRestore;
            }

            if (authType === 'bearer' && !adminOnly) {
                result = result.replace(
                    /(['"])X-API-Key\1(\s*[:=]\s*)(['"])your_api_key\3\s*[,;]?\s*(['"])X-API-Secret\4\s*[:=]\s*(['"])your_api_secret\5/g,
                    (m, q, sep, q2) => `${q}Authorization${q}${sep}${q2}Bearer your_bearer_token${q2}`
                );
                result = result.replace(/-H "X-API-Key: your_api_key"(\s*\\?\s*)-H "X-API-Secret: your_api_secret"/g, '-H "Authorization: Bearer your_bearer_token"');
            }

            if (adminOnly) {
                const hdr = apiBuilderLang === 'javascript' ? '//' : '#';
                result = `${hdr} Admin only: needs an API key + secret whose key has the admin permission\n${hdr} (or a signed-in admin session). Bearer tokens are not accepted on this route.\n` + result;
            }

            return result;
        }

        return code;
}
