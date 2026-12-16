$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$phrases = Get-Content -LiteralPath (Join-Path $root 'config/phrases.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$target = Join-Path $root 'public/audio/voice/friend_final.wav'
$temporary = Join-Path ([IO.Path]::GetTempPath()) "kolya-final-$([Guid]::NewGuid()).wav"

$voice = New-Object -ComObject SAPI.SpVoice
$token = New-Object -ComObject SAPI.SpObjectToken
$token.SetId('HKEY_LOCAL_MACHINE\SOFTWARE\Microsoft\Speech_OneCore\Voices\Tokens\MSTTS_V110_ruRU_PavelM')
$voice.Voice = $token
$voice.Rate = 1
$stream = New-Object -ComObject SAPI.SpFileStream

try {
    $stream.Open($temporary, 3, $false)
    try {
        $voice.AudioOutputStream = $stream
        $voice.Speak($phrases.final) | Out-Null
    } finally {
        $stream.Close()
    }

    $filters = 'highpass=f=78,equalizer=f=2600:t=q:w=1:g=1.6,acompressor=threshold=0.12:ratio=2:attack=6:release=78,volume=2.05,alimiter=limit=0.85:level=0:latency=1'
    ffmpeg -v error -y -i $temporary -ac 1 -ar 24000 -af $filters $target
    if ($LASTEXITCODE) { throw 'FFmpeg could not finish the final voice clip.' }
} finally {
    if (Test-Path -LiteralPath $temporary) { Remove-Item -LiteralPath $temporary }
}
