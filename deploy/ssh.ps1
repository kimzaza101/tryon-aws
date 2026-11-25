# SSH into the TryOn web server from any Windows PC (Windows 10/11 ship with ssh).
# Usage:  powershell -ExecutionPolicy Bypass -File deploy\ssh.ps1 [-Key C:\path\vockey.pem] [-Ip 1.2.3.4] [command to run instead of a shell]
# With the AWS CLI and lab credentials it finds the server's current IP itself and opens port 22
# for this PC's public IP (SSH is closed to every other IP). Without the AWS CLI, pass -Ip.
[CmdletBinding(PositionalBinding = $false)]
param(
  [string]$Key = "$HOME\.ssh\vockey.pem",
  [string]$Ip = '',
  [string]$Stack = 'tryon-web',
  [string]$Region = 'us-east-1',
  [Parameter(ValueFromRemainingArguments = $true)][string[]]$Cmd
)

if (-not (Get-Command ssh -ErrorAction SilentlyContinue)) { throw 'ssh not found: Settings > System > Optional features > OpenSSH Client' }
if (-not (Test-Path $Key)) { throw "key not found: $Key (AWS Academy > AWS Details > Download PEM, then pass -Key)" }

# ssh refuses a key other users can read
icacls $Key /inheritance:r /grant:r "$($env:USERNAME):R" | Out-Null

if (Get-Command aws -ErrorAction SilentlyContinue) {
  $id = aws cloudformation describe-stacks --stack-name $Stack --region $Region --query "Stacks[0].Outputs[?OutputKey=='InstanceId'].OutputValue" --output text
  if ($LASTEXITCODE -eq 0 -and $id) {
    $info = aws ec2 describe-instances --instance-ids $id --region $Region --query 'Reservations[0].Instances[0].[PublicIpAddress,SecurityGroups[0].GroupId]' --output text
    $found, $sg = $info -split '\s+'
    if (-not $Ip) { $Ip = $found }
    $me = (Invoke-RestMethod 'https://checkip.amazonaws.com').Trim()
    $open = aws ec2 describe-security-groups --group-ids $sg --region $Region --query "SecurityGroups[0].IpPermissions[?FromPort==``22``].IpRanges[].CidrIp" --output text
    if ($open -notmatch [regex]::Escape("$me/32")) {
      aws ec2 authorize-security-group-ingress --group-id $sg --protocol tcp --port 22 --cidr "$me/32" --region $Region | Out-Null
      "opened port 22 for $me"
    }
  } else { 'AWS CLI could not read the stack (credentials expired?): run set-aws-creds.ps1 or pass -Ip' }
}
if (-not $Ip) { throw 'no server IP: pass -Ip (see the EC2 console or the WebUrl output of the tryon-web stack)' }

"ssh ec2-user@$Ip"
ssh -i $Key -o StrictHostKeyChecking=accept-new -o ServerAliveInterval=60 "ec2-user@$Ip" @Cmd
