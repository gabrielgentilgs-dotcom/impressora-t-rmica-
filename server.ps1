$ErrorActionPreference = "Stop"
$HostAddress = "127.0.0.1"
$Port = 3210
$Root = $PSScriptRoot
$Listener = New-Object System.Net.HttpListener
$Listener.Prefixes.Add("http://${HostAddress}:${Port}/")

function Send-Json($Response, [int]$Status, $Body) {
    $bytes = [System.Text.Encoding]::UTF8.GetBytes(($Body | ConvertTo-Json -Compress))
    $Response.StatusCode = $Status
    $Response.ContentType = "application/json; charset=utf-8"
    $Response.Headers.Add("Cache-Control", "no-store")
    $Response.ContentLength64 = $bytes.Length
    $Response.OutputStream.Write($bytes, 0, $bytes.Length)
    $Response.Close()
}

function Assert-Printer($Data) {
    $ip = [string]$Data.ip
    $port = 0
    if ($ip -notmatch '^\d{1,3}(\.\d{1,3}){3}$') {
        throw "Informe um IPv4 privado válido da rede local, como 192.168.1.50."
    }

    $octets = $ip.Split(".") | ForEach-Object { [int]$_ }
    if (@($octets | Where-Object { $_ -lt 0 -or $_ -gt 255 }).Count -gt 0) {
        throw "Informe um endereço IPv4 da rede local."
    }
    $privateAddress = $octets[0] -eq 10 -or
        ($octets[0] -eq 192 -and $octets[1] -eq 168) -or
        ($octets[0] -eq 172 -and $octets[1] -ge 16 -and $octets[1] -le 31)
    if (-not $privateAddress) {
        throw "Use o IP privado da impressora na rede local (10.x, 172.16-31.x ou 192.168.x)."
    }
    if (-not [int]::TryParse([string]$Data.port, [ref]$port) -or $port -lt 1 -or $port -gt 65535) {
        throw "A porta deve ser um número entre 1 e 65535."
    }
    return @{ Ip = $ip; Port = $port }
}

function Connect-Printer($Printer) {
    $client = New-Object System.Net.Sockets.TcpClient
    $result = $client.BeginConnect($Printer.Ip, $Printer.Port, $null, $null)
    if (-not $result.AsyncWaitHandle.WaitOne(5000)) {
        $client.Close()
        throw "Tempo esgotado ao conectar à impressora."
    }
    try {
        $client.EndConnect($result)
    } catch {
        $client.Close()
        throw "Não foi possível conectar à impressora em $($Printer.Ip):$($Printer.Port). Confira o IP, a porta e a conexão de rede."
    }
    return $client
}

function Send-PrintJob($Printer, $Data) {
    $width = 0
    $height = 0
    if (-not [int]::TryParse([string]$Data.width, [ref]$width) -or
        -not [int]::TryParse([string]$Data.height, [ref]$height) -or
        $width -lt 8 -or $width -gt 832 -or $height -lt 1 -or $height -gt 10000) {
        throw "Dimensões de impressão inválidas."
    }

    $bytesPerRow = [int][Math]::Ceiling($width / 8.0)
    $expectedLength = $bytesPerRow * $height
    if ($expectedLength -gt 4MB) {
        throw "A imagem é grande demais para imprimir. Reduza a altura do conteúdo."
    }

    try {
        $bitmap = [Convert]::FromBase64String([string]$Data.bitmap)
    } catch {
        throw "Os dados da imagem estão incompletos ou inválidos."
    }
    if ($bitmap.Length -ne $expectedLength) {
        throw "Os dados da imagem estão incompletos ou inválidos."
    }

    $payload = New-Object 'System.Collections.Generic.List[byte]'
    $payload.AddRange([byte[]]@(0x1B, 0x40, 0x1D, 0x76, 0x30, 0x00,
        ($bytesPerRow -band 0xFF), (($bytesPerRow -shr 8) -band 0xFF),
        ($height -band 0xFF), (($height -shr 8) -band 0xFF)))
    $payload.AddRange($bitmap)
    $payload.AddRange([byte[]]@(0x0A, 0x0A, 0x1D, 0x56, 0x00))

    $client = Connect-Printer $Printer
    try {
        $stream = $client.GetStream()
        $stream.WriteTimeout = 5000
        $bytes = $payload.ToArray()
        $stream.Write($bytes, 0, $bytes.Length)
        $stream.Flush()
    } finally {
        $client.Close()
    }
}

function Handle-Request($Context) {
    $request = $Context.Request
    $response = $Context.Response
    $route = $request.Url.AbsolutePath

    if ($request.HttpMethod -eq "POST" -and ($route -eq "/api/test" -or $route -eq "/api/print")) {
        $origin = $request.Headers["Origin"]
        if ($origin) {
            try {
                $originUri = [Uri]$origin
                if (($originUri.Host -ne "127.0.0.1" -and $originUri.Host -ne "localhost") -or
                    $originUri.Port -ne $Port) {
                    Send-Json $response 403 @{ error = "Origem da solicitação não permitida." }
                    return
                }
            } catch {
                Send-Json $response 403 @{ error = "Origem da solicitação não permitida." }
                return
            }
        }

        try {
            if ($request.ContentLength64 -gt 8MB) {
                throw "O trabalho enviado excede o limite de 8 MB."
            }
            $reader = New-Object System.IO.StreamReader($request.InputStream, $request.ContentEncoding)
            $data = $reader.ReadToEnd() | ConvertFrom-Json
            $printer = Assert-Printer $data
            if ($route -eq "/api/print") {
                Send-PrintJob $printer $data
                Send-Json $response 200 @{ ok = $true; message = "Trabalho enviado à impressora." }
            } else {
                $client = Connect-Printer $printer
                $client.Close()
                Send-Json $response 200 @{ ok = $true; message = "Conexão estabelecida com a impressora." }
            }
        } catch {
            Send-Json $response 400 @{ error = $_.Exception.Message }
        }
        return
    }

    if ($request.HttpMethod -ne "GET" -and $request.HttpMethod -ne "HEAD") {
        Send-Json $response 405 @{ error = "Método não permitido." }
        return
    }

    $files = @{
        "/" = @{ Name = "index.html"; Type = "text/html; charset=utf-8" }
        "/index.html" = @{ Name = "index.html"; Type = "text/html; charset=utf-8" }
        "/styles.css" = @{ Name = "styles.css"; Type = "text/css; charset=utf-8" }
        "/app.js" = @{ Name = "app.js"; Type = "text/javascript; charset=utf-8" }
    }
    if (-not $files.ContainsKey($route)) {
        Send-Json $response 404 @{ error = "Arquivo não encontrado." }
        return
    }

    $file = $files[$route]
    $bytes = [System.IO.File]::ReadAllBytes((Join-Path $Root $file.Name))
    $response.StatusCode = 200
    $response.ContentType = $file.Type
    $response.Headers.Add("Cache-Control", "no-store")
    $response.ContentLength64 = $bytes.Length
    if ($request.HttpMethod -ne "HEAD") {
        $response.OutputStream.Write($bytes, 0, $bytes.Length)
    }
    $response.Close()
}

try {
    $Listener.Start()
    Write-Host "Editor térmico disponível em http://${HostAddress}:${Port}/"
    Write-Host "Feche esta janela para encerrar o serviço local."
    while ($Listener.IsListening) {
        try {
            $context = $Listener.GetContext()
            Handle-Request $context
        } catch {
            Write-Host "Falha ao processar solicitação: $($_.Exception.Message)" -ForegroundColor Yellow
        }
    }
} finally {
    $Listener.Stop()
    $Listener.Close()
}
