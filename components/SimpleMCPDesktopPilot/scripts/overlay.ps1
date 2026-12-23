param([Parameter(Mandatory=$true)][string]$StopFile, [int]$Seconds = 120)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type -ReferencedAssemblies System.Windows.Forms, System.Drawing @"
using System;
using System.Drawing;
using System.IO;
using System.Windows.Forms;
public class DesktopPilotOverlay : Form {
  private Timer _timer;
  private Label _label;
  private string _stopFile;
  private DateTime _endAt;
  public DesktopPilotOverlay(string stopFile, int seconds) {
    _stopFile = stopFile;
    _endAt = DateTime.Now.AddSeconds(Math.Max(1, seconds));
    Text = "DesktopPilot 设备占用提示";
    FormBorderStyle = FormBorderStyle.None;
    StartPosition = FormStartPosition.Manual;
    TopMost = true;
    ShowInTaskbar = false;
    Size = new Size(620, 84);
    var screen = Screen.PrimaryScreen.WorkingArea;
    Location = new Point(screen.Left + Math.Max(10, (screen.Width - Width) / 2), screen.Top + 12);
    BackColor = Color.FromArgb(180, 34, 34);
    var title = new Label { Text = "DesktopPilot 正在接管鼠标和键盘", ForeColor = Color.White, Font = new Font("Microsoft YaHei UI", 15, FontStyle.Bold), AutoSize = false, Location = new Point(18, 10), Size = new Size(584, 30), TextAlign = ContentAlignment.MiddleCenter };
    _label = new Label { ForeColor = Color.FromArgb(255, 245, 200), Font = new Font("Microsoft YaHei UI", 10, FontStyle.Regular), AutoSize = false, Location = new Point(18, 44), Size = new Size(584, 26), TextAlign = ContentAlignment.MiddleCenter };
    Controls.Add(title); Controls.Add(_label);
    UpdateLabel();
    _timer = new Timer { Interval = 250 };
    _timer.Tick += (s, e) => { if (File.Exists(_stopFile)) { Close(); return; } if (DateTime.Now >= _endAt) { Close(); return; } UpdateLabel(); };
    _timer.Start();
  }
  protected override bool ShowWithoutActivation { get { return true; } }
  protected override CreateParams CreateParams {
    get { var cp = base.CreateParams; cp.ExStyle |= 0x08000000 | 0x00000080; return cp; }
  }
  private void UpdateLabel() {
    int remaining = Math.Max(0, (int)Math.Ceiling((_endAt - DateTime.Now).TotalSeconds));
    _label.Text = "按 Esc 立即停止 · 授权租约约 " + remaining + " 秒（到期自动释放）";
  }
  protected override void OnFormClosed(FormClosedEventArgs e) { if (_timer != null) _timer.Stop(); base.OnFormClosed(e); }
}
"@
$form = New-Object DesktopPilotOverlay($StopFile, $Seconds)
[System.Windows.Forms.Application]::Run($form)
