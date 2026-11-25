#!/usr/bin/env bash
# SSH into the TryOn web server from macOS, Linux or Git Bash.
# Usage:  bash deploy/ssh.sh [path/to/vockey.pem] [server-ip] [command to run instead of a shell]
# With the AWS CLI and lab credentials it finds the server's current IP itself and opens port 22
# for this machine's public IP (SSH is closed to every other IP). Without the AWS CLI, pass the IP.
set -euo pipefail
KEY="${1:-$HOME/.ssh/vockey.pem}"
IP="${2:-}"
shift $(( $# < 2 ? $# : 2 ))
STACK="${STACK:-tryon-web}"
REGION="${REGION:-us-east-1}"

command -v ssh >/dev/null || { echo "ssh not found: install OpenSSH" >&2; exit 1; }
[ -f "$KEY" ] || { echo "key not found: $KEY (AWS Academy > AWS Details > Download PEM)" >&2; exit 1; }
chmod 400 "$KEY" 2>/dev/null || true  # ssh refuses a key other users can read

if command -v aws >/dev/null; then
  if ID=$(aws cloudformation describe-stacks --stack-name "$STACK" --region "$REGION" \
      --query "Stacks[0].Outputs[?OutputKey=='InstanceId'].OutputValue" --output text 2>/dev/null | tr -d '\r') && [ -n "$ID" ]; then
    # tr -d '\r': aws.exe under Git Bash ends lines with CRLF
    read -r FOUND SG < <(aws ec2 describe-instances --instance-ids "$ID" --region "$REGION" \
      --query 'Reservations[0].Instances[0].[PublicIpAddress,SecurityGroups[0].GroupId]' --output text | tr -d '\r')
    IP="${IP:-$FOUND}"
    ME=$(curl -fsS https://checkip.amazonaws.com | tr -d '[:space:]')
    OPEN=$(aws ec2 describe-security-groups --group-ids "$SG" --region "$REGION" \
      --query 'SecurityGroups[0].IpPermissions[?FromPort==`22`].IpRanges[].CidrIp' --output text | tr -d '\r')
    if ! grep -qw "$ME/32" <<<"$OPEN"; then
      aws ec2 authorize-security-group-ingress --group-id "$SG" --protocol tcp --port 22 \
        --cidr "$ME/32" --region "$REGION" >/dev/null
      echo "opened port 22 for $ME"
    fi
  else
    echo "AWS CLI could not read the stack (credentials expired?): refresh them or pass the IP" >&2
  fi
fi
[ -n "$IP" ] || { echo "no server IP: bash deploy/ssh.sh <key> <ip>" >&2; exit 1; }

echo "ssh ec2-user@$IP"
exec ssh -F /dev/null -i "$KEY" -o StrictHostKeyChecking=accept-new -o ServerAliveInterval=60 "ec2-user@$IP" "$@"
