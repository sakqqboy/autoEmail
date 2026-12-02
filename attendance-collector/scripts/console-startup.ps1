function Read-PrivateText($label) {
    $secure = Read-Host $label -AsSecureString
    $address = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
    try { return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($address) }
    finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($address); $secure.Dispose() }
}

function New-ConsoleBootPlan($destination,$profile,$edition) {
    [pscustomobject]@{
        Name = "TCF Connect Data Service $edition"
        Shell = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
        Arguments = '-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File "'+(Join-Path $destination 'Start Data Service.ps1')+'" -Background -ProfileRoot "'+$profile+'"'
        Root = $destination
    }
}

function Assert-ConsolePatchBootTask($task,$plan,$identity) {
    $ownerMatches = $task.Principal.UserId -in @($identity.Name,$identity.User.Value)
    if (!$ownerMatches -and $task.Principal.UserId) {
        try {
            $registered = [Security.Principal.NTAccount]::new($task.Principal.UserId)
            $ownerMatches = $registered.Translate([Security.Principal.SecurityIdentifier]).Value -eq $identity.User.Value
        } catch { $ownerMatches = $false }
    }
    if ($task.TaskPath -ne '\' -or $task.TaskName -ne $plan.Name -or
        !$ownerMatches -or
        $task.Principal.LogonType -ne 'Password' -or $task.Principal.RunLevel -ne 'Limited' -or
        !$task.Settings.Enabled -or $task.Actions.Count -ne 1 -or
        $task.Actions[0].Execute -ne $plan.Shell -or
        $task.Actions[0].Arguments -ne $plan.Arguments -or
        $task.Actions[0].WorkingDirectory -ne $plan.Root -or
        $task.Triggers.Count -ne 1 -or !$task.Triggers[0].Enabled -or
        $task.Triggers[0].CimClass.CimClassName -ne 'MSFT_TaskBootTrigger') {
        throw 'The registered startup task does not match this Data Service installation and Windows account.'
    }
}

function Register-ConsoleBootTask($plan) {
    $identity=[Security.Principal.WindowsIdentity]::GetCurrent()
    $prior=Get-ScheduledTask -TaskName $plan.Name -TaskPath '\' -ErrorAction SilentlyContinue
    if ($prior -and $prior.Principal.LogonType -eq 'Password' -and
        $prior.Principal.UserId -in @($identity.Name,$identity.User.Value) -and
        $prior.Actions.Count -eq 1 -and $prior.Actions[0].Execute -eq $plan.Shell -and
        $prior.Actions[0].Arguments -eq $plan.Arguments -and
        $prior.Triggers.Count -eq 1 -and $prior.Triggers[0].Enabled -and
        $prior.Triggers[0].CimClass.CimClassName -eq 'MSFT_TaskBootTrigger' -and
        $prior.Settings.Enabled -and $prior.Settings.ExecutionTimeLimit -eq 'PT0S') { return }
    $action=New-ScheduledTaskAction -Execute $plan.Shell -Argument $plan.Arguments -WorkingDirectory $plan.Root
    $trigger=New-ScheduledTaskTrigger -AtStartup
    $trigger.Delay='PT25S'
    $settings=New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -StartWhenAvailable -MultipleInstances IgnoreNew -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1)
    $password=Read-PrivateText "Windows password for $($identity.Name) (Task Scheduler)"
    try {
        if ([string]::IsNullOrEmpty($password)) { throw 'Task Scheduler requires the Windows account password.' }
        Register-ScheduledTask -TaskName $plan.Name -TaskPath '\' -Action $action -Trigger $trigger -Settings $settings -User $identity.Name -Password $password -RunLevel Limited -Force | Out-Null
    } finally { $password=$null }
}
function Read-ConsoleRestartPassword([switch]$AllowGenerate) {
    Add-Type -AssemblyName System.Windows.Forms
    $form = New-Object Windows.Forms.Form
    try {
        $form.Text = 'Data Service | New restart password'
        $form.StartPosition = 'CenterScreen'
        $form.AutoSize = $true
        $form.FormBorderStyle = 'FixedDialog'
        $form.MinimizeBox = $false
        $form.MaximizeBox = $false
        $panel = New-Object Windows.Forms.FlowLayoutPanel
        $panel.FlowDirection = 'TopDown'
        $panel.WrapContents = $false
        $panel.AutoSize = $true
        $panel.Padding = 12
        $form.Controls.Add($panel)
        $fields = foreach ($title in @('New restart password','Confirm restart password')) {
            $label = New-Object Windows.Forms.Label
            $label.Text = $title
            $label.AutoSize = $true
            $panel.Controls.Add($label)
            $field = New-Object Windows.Forms.TextBox
            $field.Width = 340
            $field.MaxLength = 0
            $field.UseSystemPasswordChar = $true
            $panel.Controls.Add($field)
            $field
        }
        $save = New-Object Windows.Forms.Button
        $save.Text = 'Use password'
        $save.AutoSize = $true
        $save.Enabled = $false
        $save.DialogResult = 'OK'
        $panel.Controls.Add($save)
        $form.AcceptButton = $save
        $update = { $save.Enabled = $fields[0].Text.Length -gt 0 -and $fields[0].Text -ceq $fields[1].Text }
        foreach ($field in $fields) { $field.Add_TextChanged($update) }
        if ($AllowGenerate) {
            $generate = New-Object Windows.Forms.Button
            $generate.Text = 'Generate a password for me'
            $generate.AutoSize = $true
            $generate.DialogResult = 'Yes'
            $panel.Controls.Add($generate)
        }
        $choice = $form.ShowDialog()
        if ($choice -eq 'Yes' -and $AllowGenerate) { return '' }
        if ($choice -ne 'OK') { throw 'Restart password setup cancelled.' }
        return $fields[0].Text
    } finally { $form.Dispose() }
}
