using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;

namespace BiliSpaceClone
{
    static class Program
    {
        [DllImport("kernel32.dll")]
        static extern IntPtr GetConsoleWindow();
        [DllImport("user32.dll")]
        static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

        static void HideConsole()
        {
            try
            {
                IntPtr h = GetConsoleWindow();
                if (h != IntPtr.Zero) ShowWindow(h, 0);
            }
            catch { }
        }

        public static void WriteLog(string msg)
        {
            try
            {
                File.AppendAllText(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "launcher.log"), DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + " " + msg + Environment.NewLine);
            }
            catch { }
        }

        [STAThread]
        static void Main(string[] args)
        {
            AppDomain.CurrentDomain.UnhandledException += delegate(object s, UnhandledExceptionEventArgs e) { WriteLog("UNHANDLED: " + e.ExceptionObject); };
            Application.ThreadException += delegate(object s, ThreadExceptionEventArgs e) { WriteLog("THREAD: " + e.Exception); };
            HideConsole();
            WriteLog("Main start args=" + string.Join(" ", args));
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            bool noBrowser = false;
            foreach (var a in args)
            {
                if (a == "--no-browser") noBrowser = true;
            }
            Application.Run(new LauncherContext(noBrowser));
        }
    }

    class LauncherContext : ApplicationContext
    {
        const string Url = "http://127.0.0.1:43110";
        readonly NotifyIcon tray;
        Process serverProcess;
        bool startedByUs;
        bool exiting;
        readonly bool noBrowser;

        static void WriteLog(string msg)
        {
            Program.WriteLog(msg);
        }

        public LauncherContext(bool noBrowser)
        {
            this.noBrowser = noBrowser;
            tray = new NotifyIcon();
            tray.Icon = LoadTrayIcon();
            tray.Text = "BiliSpace 复刻机";
            var menu = new ContextMenuStrip();
            menu.Items.Add("打开主页", null, delegate { OpenBrowser(); });
            menu.Items.Add("退出", null, delegate { ExitLauncher(); });
            tray.ContextMenuStrip = menu;
            tray.DoubleClick += delegate { OpenBrowser(); };
            tray.Visible = true;

            string baseDir = AppDomain.CurrentDomain.BaseDirectory;
            WriteLog("baseDir=" + baseDir);
            string serverJs = Path.Combine(baseDir, "server.js");
            WriteLog("server.js exists=" + File.Exists(serverJs));
            if (!File.Exists(serverJs))
            {
                MessageBox.Show("找不到 server.js。请把本程序放在 BiliSpace 复刻机的程序目录中运行。", "BiliSpace 复刻机", MessageBoxButtons.OK, MessageBoxIcon.Error);
                ExitLauncher();
                return;
            }

            WriteLog("checking existing server");
            if (IsServerRunning())
            {
                WriteLog("server already running");
                tray.BalloonTipTitle = "BiliSpace 复刻机";
                tray.BalloonTipText = "检测到服务已在运行，已打开主页。";
                tray.ShowBalloonTip(3000);
                if (!noBrowser) OpenBrowser();
                return;
            }

            string nodeExe = FindNode(baseDir);
            WriteLog("nodeExe=" + (nodeExe ?? "null"));
            if (nodeExe == null)
            {
                MessageBox.Show("找不到 node.exe。请确认程序包完整（runtime\node.exe）。", "BiliSpace 复刻机", MessageBoxButtons.OK, MessageBoxIcon.Error);
                ExitLauncher();
                return;
            }

            try
            {
                var psi = new ProcessStartInfo();
                psi.FileName = nodeExe;
                psi.Arguments = "\"server.js\"";
                psi.WorkingDirectory = baseDir;
                psi.UseShellExecute = false;
                psi.CreateNoWindow = true;
                psi.WindowStyle = ProcessWindowStyle.Hidden;
                serverProcess = Process.Start(psi);
                startedByUs = true;
                WriteLog("node started pid=" + (serverProcess == null ? "null" : serverProcess.Id.ToString()));
            }
            catch (Exception ex)
            {
                MessageBox.Show("启动服务失败：" + ex.Message, "BiliSpace 复刻机", MessageBoxButtons.OK, MessageBoxIcon.Error);
                ExitLauncher();
                return;
            }

            var waiter = new Thread(delegate()
            {
                bool ok = false;
                for (int i = 0; i < 120; i++)
                {
                    if (IsServerRunning()) { ok = true; break; }
                    if (serverProcess != null && serverProcess.HasExited) break;
                    Thread.Sleep(500);
                }
                WriteLog("wait result ok=" + ok);
                if (ok)
                {
                    tray.BalloonTipTitle = "BiliSpace 复刻机";
                    tray.BalloonTipText = "服务已启动，正在打开主页。";
                    tray.ShowBalloonTip(3000);
                    if (!noBrowser) OpenBrowser();
                }
                else
                {
                    WriteLog("start failed");
                    MessageBox.Show("服务启动超时或异常退出。请检查程序目录是否完整，或端口 43110 是否被占用。", "BiliSpace 复刻机", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                }
            });
            waiter.IsBackground = true;
            waiter.Start();
        }

        static Icon LoadTrayIcon()
        {
            try
            {
                Icon icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
                if (icon != null) return icon;
            }
            catch { }
            try
            {
                string iconPath = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "BiliSpaceClone.ico");
                if (File.Exists(iconPath)) return new Icon(iconPath);
            }
            catch { }
            return SystemIcons.Application;
        }

        static bool IsServerRunning()
        {
            try
            {
                var req = (HttpWebRequest)WebRequest.Create(Url + "/api/health");
                req.Timeout = 1500;
                req.ReadWriteTimeout = 1500;
                req.Method = "GET";
                using (var res = (HttpWebResponse)req.GetResponse())
                {
                    return res.StatusCode == HttpStatusCode.OK;
                }
            }
            catch { return false; }
        }

        static string FindNode(string baseDir)
        {
            string[] candidates = new string[] {
                Path.Combine(baseDir, "runtime", "node.exe"),
                Path.Combine(baseDir, "node.exe")
            };
            foreach (var c in candidates)
            {
                if (File.Exists(c)) return c;
            }
            string path = Environment.GetEnvironmentVariable("PATH") ?? "";
            foreach (var dir in path.Split(Path.PathSeparator))
            {
                try
                {
                    string c = Path.Combine(dir.Trim(), "node.exe");
                    if (File.Exists(c)) return c;
                }
                catch { }
            }
            return null;
        }

        void OpenBrowser()
        {
            WriteLog("OpenBrowser");
            try
            {
                Process.Start(new ProcessStartInfo(Url) { UseShellExecute = true });
            }
            catch (Exception ex)
            {
                MessageBox.Show("无法打开浏览器：" + ex.Message + "\n请手动访问 " + Url, "BiliSpace 复刻机", MessageBoxButtons.OK, MessageBoxIcon.Information);
            }
        }

        void ExitLauncher()
        {
            WriteLog("ExitLauncher");
            if (exiting) return;
            exiting = true;
            try
            {
                if (startedByUs && serverProcess != null && !serverProcess.HasExited)
                {
                    serverProcess.Kill();
                    serverProcess.WaitForExit(3000);
                }
            }
            catch { }
            try { tray.Visible = false; tray.Dispose(); } catch { }
            ExitThread();
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                try { tray.Visible = false; tray.Dispose(); } catch { }
            }
            base.Dispose(disposing);
        }
    }
}
