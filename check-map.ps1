param([switch]$UseStadiaKey)

$key = ''
if ($UseStadiaKey) {
    $secret = Read-Host 'Stadia Maps API key' -AsSecureString
    $key = [System.Net.NetworkCredential]::new('', $secret).Password
}
function Test-MapResource($label, $url) {
    $headers = ''
    if ($key -and $url.StartsWith('https://tiles.stadiamaps.com/')) {
        $headers = 'header = "Authorization: Stadia-Auth ' + $key + '"'
    }
    Write-Host ('{0,-16}' -f $label) -NoNewline
    $headers | curl.exe -q -K - -sS --connect-timeout 6 --max-time 20 -A 'LocatorMapCheck/1.0' -o NUL -w "HTTP %{http_code}  %{remote_ip}  %{size_download} bytes  %{time_total}s  %{content_type}\n" $url
    if ($LASTEXITCODE) { Write-Host "curl exit $LASTEXITCODE" }
}
Test-MapResource Stadia-style https://tiles.stadiamaps.com/styles/alidade_smooth.json
Test-MapResource Stadia-index https://tiles.stadiamaps.com/data/openmaptiles.json
Test-MapResource Stadia-vector https://tiles.stadiamaps.com/data/openmaptiles/10/619/320.pbf
Test-MapResource OSM-raster https://tile.openstreetmap.org/10/619/320.png
Test-MapResource OFM-style https://tiles.openfreemap.org/styles/liberty
try {
    $template = (Invoke-RestMethod https://tiles.openfreemap.org/planet -TimeoutSec 10).tiles[0]
    Test-MapResource OFM-vector ($template.Replace('{z}', '10').Replace('{x}', '619').Replace('{y}', '320'))
} catch { Write-Warning "OFM index: $_" }
