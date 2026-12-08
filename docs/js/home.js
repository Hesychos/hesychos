// 首页交互：敲门动画 -> 单击空白处放大小屋并显示 Welcome -> 进入室内房间 + 深浅模式同步
(function () {
  function initHome() {
    var root = document.querySelector("[data-hx-home]");
    if (!root || root.dataset.hxBound) return;
    root.dataset.hxBound = "1";

    var cover = root.querySelector("[data-hx-cover]");
    var stage = root.querySelector("[data-hx-stage]");
    var art = root.querySelector("[data-hx-art]");
    var welcome = root.querySelector("[data-hx-welcome]");
    var scene = root.querySelector("[data-hx-scene]");
    var tip = root.querySelector("[data-hx-tip]");
    var themeBtn = root.querySelector("[data-hx-theme]");
    var replayBtn = root.querySelector("[data-hx-replay]");
    var roomSvg = root.querySelector("[data-hx-room-svg]");

    // 移动端竖屏切换更狭长紧凑的房间 viewBox，桌面端保持原宽幅比例
    if (roomSvg && window.matchMedia) {
      var mobileMq = window.matchMedia("(max-width: 720px)");
      function syncRoomViewBox() {
        roomSvg.setAttribute("viewBox", mobileMq.matches ? "70 -135 760 860" : "0 0 900 650");
      }
      syncRoomViewBox();
      if (mobileMq.addEventListener) {
        mobileMq.addEventListener("change", syncRoomViewBox);
      } else if (mobileMq.addListener) {
        mobileMq.addListener(syncRoomViewBox);
      }
    }

    var reduceMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    var timers = [];

    function later(fn, ms) {
      var id = window.setTimeout(fn, ms);
      timers.push(id);
      return id;
    }

    function clearTimers() {
      while (timers.length) window.clearTimeout(timers.pop());
    }

    // 同步切换 Zensical / Material 的深浅模式
    function toggleSiteTheme() {
      var inputs = Array.prototype.slice.call(document.querySelectorAll('input[name="__palette"]'));
      if (inputs.length >= 2) {
        var currentIdx = inputs.findIndex(function (inp) { return inp.checked; });
        var nextIdx = currentIdx >= 0 ? (currentIdx + 1) % inputs.length : 0;
        inputs[nextIdx].click();
      } else {
        var cur = document.body.getAttribute("data-md-color-scheme");
        document.body.setAttribute("data-md-color-scheme", cur === "slate" ? "default" : "slate");
      }
    }

    if (themeBtn) {
      themeBtn.addEventListener("click", function (e) {
        e.stopPropagation();
        toggleSiteTheme();
      });
    }

    // 居中并放大左侧小屋
    function zoomHouseToCenter() {
      if (!art) return;
      art.style.transform = "";
      var rect = art.getBoundingClientRect();
      var vw = window.innerWidth;
      var vh = window.innerHeight;
      var targetScale = Math.min(1.36, (vh * 0.56) / Math.max(rect.height, 1), (vw * 0.72) / Math.max(rect.width, 1));
      if (targetScale < 1.05) targetScale = 1.08;
      var cx = rect.left + rect.width / 2;
      var cy = rect.top + rect.height / 2;
      var targetX = vw / 2;
      var targetY = vh * 0.43;
      var dx = targetX - cx;
      var dy = targetY - cy;
      art.style.transform = "translate(" + dx.toFixed(1) + "px, " + dy.toFixed(1) + "px) scale(" + targetScale.toFixed(3) + ")";
      if (welcome) {
        var bottomAfter = targetY + (rect.height * targetScale) / 2;
        var topPos = Math.min(vh - 72, bottomAfter + 12);
        welcome.style.top = topPos.toFixed(1) + "px";
        welcome.style.bottom = "auto";
      }
    }

    // 进入欢迎转场 -> 几秒后进入室内房间
    function startEnterSequence() {
      if (root.dataset.state !== "cover" || root.dataset.ready !== "1") return;
      clearTimers();
      root.dataset.state = "welcome";
      zoomHouseToCenter();

      var holdMs = reduceMotion ? 500 : 1750;
      later(function () {
        root.dataset.state = "exiting";
        later(function () {
          root.dataset.state = "room";
        }, reduceMotion ? 50 : 520);
      }, holdMs);
    }

    // 移动端兼容的共享 Web Audio 解锁器（封面敲门声 + 室内彩蛋共用）
    var sharedAudioCtx = null;
    function getSharedAudioCtx() {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      if (navigator.audioSession && navigator.audioSession.type !== "playback") {
        try { navigator.audioSession.type = "playback"; } catch (e) {}
      }
      if (!sharedAudioCtx) {
        sharedAudioCtx = new AC();
      }
      return sharedAudioCtx;
    }

    function unlockAudioOnce() {
      try {
        var ctx = getSharedAudioCtx();
        if (!ctx) return;
        if (ctx.state === "suspended" && ctx.resume) ctx.resume();
        // 播放 1 帧静音缓冲以在 iOS Safari 上激活音频通道
        var buf = ctx.createBuffer(1, 1, 22050);
        var src = ctx.createBufferSource();
        src.buffer = buf;
        src.connect(ctx.destination);
        if (src.start) src.start(0);
      } catch (e) {}
    }
    ["touchstart", "pointerdown", "click"].forEach(function (ev) {
      document.addEventListener(ev, unlockAudioOnce, { once: true, passive: true, capture: true });
    });

    function withAudio(fn) {
      try {
        var ctx = getSharedAudioCtx();
        if (!ctx) return;
        if (ctx.state === "suspended" && ctx.resume) {
          var p = ctx.resume();
          if (p && typeof p.then === "function") {
            p.then(function () { fn(ctx); }).catch(function () {});
            return;
          }
        }
        fn(ctx);
      } catch (e) {}
    }

    // 合成真实木门敲门声（直接在 AudioContext 时间轴上精确定时，避免手机端 setTimeout 被拦截）
    var knockNodes = [];
    function stopScheduledKnocks() {
      while (knockNodes.length) {
        try { knockNodes.pop().stop(); } catch (e) {}
      }
    }

    function scheduleDoorKnock(ctx, when, pitchMul, volMul) {
      var p = pitchMul || 1;
      var v = volMul || 1;

      // 1. 木门共鸣主敲击体（适配手机扬声器的中低频段）
      var bodyOsc = ctx.createOscillator();
      var bodyGain = ctx.createGain();
      bodyOsc.type = "triangle";
      bodyOsc.frequency.setValueAtTime(290 * p, when);
      bodyOsc.frequency.exponentialRampToValueAtTime(125 * p, when + 0.065);
      bodyGain.gain.setValueAtTime(0.0001, when);
      bodyGain.gain.linearRampToValueAtTime(0.85 * v, when + 0.004);
      bodyGain.gain.exponentialRampToValueAtTime(0.0008, when + 0.095);
      bodyOsc.connect(bodyGain);
      bodyGain.connect(ctx.destination);
      bodyOsc.start(when);
      bodyOsc.stop(when + 0.105);
      knockNodes.push(bodyOsc);

      // 2. 清脆木质泛音（“笃”的木头质感）
      var woodOsc = ctx.createOscillator();
      var woodGain = ctx.createGain();
      woodOsc.type = "sine";
      woodOsc.frequency.setValueAtTime(620 * p, when);
      woodOsc.frequency.exponentialRampToValueAtTime(310 * p, when + 0.036);
      woodGain.gain.setValueAtTime(0.0001, when);
      woodGain.gain.linearRampToValueAtTime(0.45 * v, when + 0.003);
      woodGain.gain.exponentialRampToValueAtTime(0.0008, when + 0.05);
      woodOsc.connect(woodGain);
      woodGain.connect(ctx.destination);
      woodOsc.start(when);
      woodOsc.stop(when + 0.055);
      knockNodes.push(woodOsc);

      // 3. 指节触门短促起音（带通噪声瞬态）
      var tapLen = Math.floor(ctx.sampleRate * 0.032);
      var tapBuf = ctx.createBuffer(1, tapLen, ctx.sampleRate);
      var tapData = tapBuf.getChannelData(0);
      for (var i = 0; i < tapLen; i++) {
        tapData[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / tapLen, 2.8);
      }
      var tapSrc = ctx.createBufferSource();
      tapSrc.buffer = tapBuf;
      var tapBp = ctx.createBiquadFilter();
      tapBp.type = "bandpass";
      tapBp.frequency.value = 1250 * p;
      tapBp.Q.value = 1.9;
      var tapGain = ctx.createGain();
      tapGain.gain.setValueAtTime(0.58 * v, when);
      tapGain.gain.exponentialRampToValueAtTime(0.0008, when + 0.03);
      tapSrc.connect(tapBp);
      tapBp.connect(tapGain);
      tapGain.connect(ctx.destination);
      tapSrc.start(when);
      knockNodes.push(tapSrc);
    }

    function scheduleThreeKnocks() {
      stopScheduledKnocks();
      try {
        var ctx = getSharedAudioCtx();
        if (!ctx) return;
        if (ctx.state === "suspended" && ctx.resume) ctx.resume();
        var t0 = ctx.currentTime;
        // 与 CSS 敲门动画完全对齐：0.9s / 1.5s / 2.1s
        scheduleDoorKnock(ctx, t0 + 0.9, 1.0, 0.96);
        scheduleDoorKnock(ctx, t0 + 1.5, 0.96, 0.9);
        scheduleDoorKnock(ctx, t0 + 2.1, 1.04, 1.0);
      } catch (e) {}
    }

    // 播放封面敲门动画（同步三下敲门声：0.9s / 1.5s / 2.1s）
    function startCover() {
      clearTimers();
      stopScheduledKnocks();
      root.dataset.state = "cover";
      root.dataset.ready = reduceMotion ? "1" : "0";
      if (art) art.style.transform = "";
      if (welcome) {
        welcome.style.top = "";
        welcome.style.bottom = "";
      }
      if (stage) {
        stage.classList.remove("play");
        void stage.offsetWidth;
        stage.classList.add("play");
      }
      if (!reduceMotion) {
        scheduleThreeKnocks();
        later(function () {
          root.dataset.ready = "1";
        }, 4100);
      }
    }

    // 单击封面任意空白处触发进屋
    if (cover) {
      cover.addEventListener("click", function () {
        startEnterSequence();
      });
    }

    // 支持键盘 Enter / Space 触发
    document.addEventListener("keydown", function (e) {
      if (root.dataset.state === "cover" && root.dataset.ready === "1" && (e.key === "Enter" || e.key === " ")) {
        e.preventDefault();
        startEnterSequence();
      }
    });

    // 室内左上角 Hesychos：回到门外重新敲门
    if (replayBtn) {
      replayBtn.addEventListener("click", function (e) {
        e.stopPropagation();
        unlockAudioOnce();
        if (location.hash === "#room") {
          history.replaceState(null, "", location.pathname + location.search);
        }
        startCover();
      });
    }

    // 室内家具悬停提示
    if (scene && tip) {
      function showTip(el, x, y) {
        tip.innerHTML = "<b>" + el.dataset.t + "</b>";
        var r = scene.getBoundingClientRect();
        tip.style.left = (x - r.left) + "px";
        tip.style.top = (y - r.top) + "px";
        tip.classList.add("on");
      }
      scene.querySelectorAll(".hot").forEach(function (el) {
        el.addEventListener("mousemove", function (e) {
          showTip(el, e.clientX, e.clientY);
        });
        el.addEventListener("mouseleave", function () {
          tip.classList.remove("on");
        });
        el.addEventListener("focus", function () {
          if (!el.matches(":focus-visible")) return;
          var b = el.getBoundingClientRect();
          showTip(el, b.left + b.width / 2, b.top);
        });
        el.addEventListener("blur", function () {
          tip.classList.remove("on");
        });
      });
      // 小猫彩蛋：点击叫一下（轻柔合成猫叫 + 跳一下 + 冒出 meow~ 气泡）
      var cat = scene.querySelector("[data-hx-cat]");
      if (cat) {
        function playMeow() {
          withAudio(function (audioCtx) {
            var now = audioCtx.currentTime;

            var osc = audioCtx.createOscillator();
            var osc2 = audioCtx.createOscillator();
            var filter = audioCtx.createBiquadFilter();
            var gain = audioCtx.createGain();

            osc.type = "triangle";
            osc2.type = "sine";
            // 轻微随机音高，每次叫都更生动
            var base = 520 + Math.random() * 90;
            osc.frequency.setValueAtTime(base, now);
            osc.frequency.exponentialRampToValueAtTime(base * 1.52, now + 0.11);
            osc.frequency.exponentialRampToValueAtTime(base * 0.84, now + 0.36);

            osc2.frequency.setValueAtTime(base * 2, now);
            osc2.frequency.exponentialRampToValueAtTime(base * 3.04, now + 0.11);
            osc2.frequency.exponentialRampToValueAtTime(base * 1.68, now + 0.36);

            filter.type = "bandpass";
            filter.frequency.setValueAtTime(1100, now);
            filter.frequency.exponentialRampToValueAtTime(1900, now + 0.12);
            filter.frequency.exponentialRampToValueAtTime(900, now + 0.36);
            filter.Q.value = 1.6;

            gain.gain.setValueAtTime(0.001, now);
            gain.gain.linearRampToValueAtTime(0.36, now + 0.045);
            gain.gain.exponentialRampToValueAtTime(0.22, now + 0.22);
            gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.39);

            var g2 = audioCtx.createGain();
            g2.gain.value = 0.28;

            osc.connect(filter);
            osc2.connect(g2);
            g2.connect(filter);
            filter.connect(gain);
            gain.connect(audioCtx.destination);

            osc.start(now);
            osc2.start(now);
            osc.stop(now + 0.4);
            osc2.stop(now + 0.4);
          });
        }

        var meows = ["meow~", "miao~", "nya~", "meow!"];
        function triggerCat(e) {
          if (e) e.stopPropagation();
          playMeow();
          cat.classList.remove("is-meow");
          void cat.offsetWidth;
          cat.classList.add("is-meow");

          var r = scene.getBoundingClientRect();
          var b = cat.getBoundingClientRect();
          var pop = document.createElement("div");
          pop.className = "hx-meow-pop";
          pop.innerHTML = "<b>" + meows[Math.floor(Math.random() * meows.length)] + "</b>";
          pop.style.left = (b.left + b.width * 0.55 - r.left) + "px";
          pop.style.top = (b.top - r.top + 4) + "px";
          scene.appendChild(pop);
          window.setTimeout(function () { pop.remove(); }, 1200);
        }

        cat.addEventListener("click", triggerCat);
        cat.addEventListener("keydown", function (e) {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            triggerCat(e);
          }
        });
      }

      // 花朵盆栽彩蛋：点击花朵轻轻摇晃
      var flower = scene.querySelector("[data-hx-flower]");
      if (flower) {
        function triggerFlower(e) {
          if (e) e.stopPropagation();
          flower.classList.remove("is-sway");
          void flower.offsetWidth;
          flower.classList.add("is-sway");
        }
        flower.addEventListener("click", triggerFlower);
        flower.addEventListener("keydown", function (e) {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            triggerFlower(e);
          }
        });
      }

      // 窗户彩蛋：点击切换月亮 / 太阳（左升右落），并与深浅色模式自动联动
      var winEl = scene.querySelector("[data-hx-window]");
      if (winEl) {
        var isDay = document.body.getAttribute("data-md-color-scheme") !== "slate";
        if (isDay) {
          winEl.classList.add("is-day-init");
        }
        function setWindowSky(day, animate) {
          if (day === isDay && animate) return;
          isDay = day;
          winEl.classList.remove("is-day-init", "is-day", "is-night");
          if (!animate) {
            if (isDay) winEl.classList.add("is-day-init");
            return;
          }
          void winEl.offsetWidth;
          winEl.classList.add(isDay ? "is-day" : "is-night");
        }
        function toggleWindow(e) {
          if (e) e.stopPropagation();
          toggleSiteTheme();
        }
        winEl.addEventListener("click", toggleWindow);
        winEl.addEventListener("keydown", function (e) {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            toggleWindow(e);
          }
        });
        // 监听全站深浅模式切换：浅色自动升太阳，深色自动升月亮
        if (window.MutationObserver) {
          var schemeObs = new MutationObserver(function () {
            var wantDay = document.body.getAttribute("data-md-color-scheme") !== "slate";
            setWindowSky(wantDay, true);
          });
          schemeObs.observe(document.body, {
            attributes: true,
            attributeFilter: ["data-md-color-scheme"],
          });
        }
      }

      // 吊灯彩蛋：点击开关灯光
      var lampEl = scene.querySelector("[data-hx-lamp]");
      if (lampEl) {
        function toggleLamp(e) {
          if (e) e.stopPropagation();
          var isOff = lampEl.classList.toggle("is-off");
          scene.classList.toggle("is-dim", isOff);
        }
        lampEl.addEventListener("click", toggleLamp);
        lampEl.addEventListener("keydown", function (e) {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            toggleLamp(e);
          }
        });
      }

      // 钟表彩蛋：每次点击分针转一圈、时针走一格
      var clockEl = scene.querySelector("[data-hx-clock]");
      if (clockEl) {
        var minHand = clockEl.querySelector(".hx-clock-min");
        var hourHand = clockEl.querySelector(".hx-clock-hour");
        var minDeg = 0;
        var hourDeg = 0;
        function spinClock(e) {
          if (e) e.stopPropagation();
          minDeg += 360;
          hourDeg += 30;
          if (minHand) minHand.style.transform = "rotate(" + minDeg + "deg)";
          if (hourHand) hourHand.style.transform = "rotate(" + hourDeg + "deg)";
        }
        clockEl.addEventListener("click", spinClock);
        clockEl.addEventListener("keydown", function (e) {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            spinClock(e);
          }
        });
      }

      // 小人彩蛋：点击睁眼 + 惊讶音效 + 头顶冒气泡，约 2.6 秒后继续睡
      var sleeperEl = scene.querySelector("[data-hx-sleeper]");
      if (sleeperEl) {
        var wakeTimer = null;
        var sleeperPop = null;

        function playSurpriseSound() {
          withAudio(function (ctx) {
            var now = ctx.currentTime;

            // 人声共振峰合成：模拟真人被吵醒时短促惊讶的一声 "Huh?!" / "诶?!"
            var master = ctx.createGain();
            master.gain.setValueAtTime(0.001, now);
            master.gain.linearRampToValueAtTime(0.62, now + 0.032);
            master.gain.setValueAtTime(0.55, now + 0.14);
            master.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
            master.connect(ctx.destination);

            // 1. 开口气声 "h-"（短促带通白噪声，增加真人呼吸感）
            var breathLen = Math.floor(ctx.sampleRate * 0.08);
            var breathBuf = ctx.createBuffer(1, breathLen, ctx.sampleRate);
            var breathData = breathBuf.getChannelData(0);
            for (var i = 0; i < breathLen; i++) {
              breathData[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / breathLen, 1.5);
            }
            var breathSrc = ctx.createBufferSource();
            breathSrc.buffer = breathBuf;
            var breathBp = ctx.createBiquadFilter();
            breathBp.type = "bandpass";
            breathBp.frequency.setValueAtTime(1650, now);
            breathBp.Q.value = 1.8;
            var breathGain = ctx.createGain();
            breathGain.gain.setValueAtTime(0.24, now);
            breathGain.gain.exponentialRampToValueAtTime(0.001, now + 0.075);
            breathSrc.connect(breathBp);
            breathBp.connect(breathGain);
            breathGain.connect(master);
            breathSrc.start(now);

            // 2. 声带锯齿波基频（带惊讶上扬语调：185Hz -> 310Hz -> 275Hz）
            var glottal = ctx.createOscillator();
            glottal.type = "sawtooth";
            glottal.frequency.setValueAtTime(185, now + 0.015);
            glottal.frequency.exponentialRampToValueAtTime(245, now + 0.07);
            glottal.frequency.exponentialRampToValueAtTime(315, now + 0.17);
            glottal.frequency.exponentialRampToValueAtTime(280, now + 0.25);

            // 柔化高频毛刺，保留温暖人声泛音
            var warmLp = ctx.createBiquadFilter();
            warmLp.type = "lowpass";
            warmLp.frequency.setValueAtTime(2600, now);
            glottal.connect(warmLp);

            // 3. 三组人声元音共振峰滤波器（"uh/eh" 惊讶开口音）
            var formants = [
              { fStart: 620, fEnd: 740, q: 5.2, gain: 0.75 },
              { fStart: 1350, fEnd: 1850, q: 6.0, gain: 0.45 },
              { fStart: 2550, fEnd: 2750, q: 7.0, gain: 0.16 },
            ];
            formants.forEach(function (fm) {
              var bp = ctx.createBiquadFilter();
              bp.type = "bandpass";
              bp.frequency.setValueAtTime(fm.fStart, now + 0.015);
              bp.frequency.exponentialRampToValueAtTime(fm.fEnd, now + 0.18);
              bp.Q.value = fm.q;
              var fg = ctx.createGain();
              fg.gain.value = fm.gain;
              warmLp.connect(bp);
              bp.connect(fg);
              fg.connect(master);
            });

            glottal.start(now + 0.015);
            glottal.stop(now + 0.29);
          });
        }

        function wakeSleeper(e) {
          if (e) e.stopPropagation();
          playSurpriseSound();
          sleeperEl.classList.add("is-awake");

          if (sleeperPop) {
            sleeperPop.remove();
            sleeperPop = null;
          }
          var r = scene.getBoundingClientRect();
          var headEl = sleeperEl.querySelector("[data-hx-sleeper-head]") || sleeperEl;
          var hb = headEl.getBoundingClientRect();
          var headX = hb.left + hb.width / 2 - r.left;
          var headTop = hb.top - r.top;

          var pop = document.createElement("div");
          pop.className = "hx-sleeper-pop";
          pop.innerHTML =
            "You interrupted <b>Mike Panhh's</b> sweet sleep!" +
            '<span class="hx-sleeper-dot hx-sleeper-dot--lg" aria-hidden="true"></span>' +
            '<span class="hx-sleeper-dot hx-sleeper-dot--sm" aria-hidden="true"></span>';

          var halfLimit = Math.min(r.width * 0.44, 140);
          var clampedLeft = Math.max(halfLimit, Math.min(r.width - halfLimit, headX));
          var tailOffset = Math.max(-76, Math.min(76, headX - clampedLeft));
          pop.style.setProperty("--tail-x", tailOffset.toFixed(1) + "px");
          pop.style.left = clampedLeft.toFixed(1) + "px";
          pop.style.top = (headTop - 22).toFixed(1) + "px";
          scene.appendChild(pop);
          sleeperPop = pop;

          if (wakeTimer) window.clearTimeout(wakeTimer);
          wakeTimer = window.setTimeout(function () {
            sleeperEl.classList.remove("is-awake");
            if (sleeperPop === pop) {
              pop.remove();
              sleeperPop = null;
            }
            wakeTimer = null;
          }, 2700);
        }
        sleeperEl.addEventListener("click", wakeSleeper);
        sleeperEl.addEventListener("keydown", function (e) {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            wakeSleeper(e);
          }
        });
      }

      // 相框彩蛋：点击轻轻抖动晃几下
      var frameEl = scene.querySelector("[data-hx-frame]");
      if (frameEl) {
        function wobbleFrame(e) {
          if (e) e.stopPropagation();
          frameEl.classList.remove("is-wobble");
          void frameEl.offsetWidth;
          frameEl.classList.add("is-wobble");
        }
        frameEl.addEventListener("click", wobbleFrame);
        frameEl.addEventListener("keydown", function (e) {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            wobbleFrame(e);
          }
        });
      }

      // 茶几彩蛋：点击震碎地板（带屏幕震动 + 碎裂音效，再点一下复原）
      var tableEl = scene.querySelector("[data-hx-table]");
      if (tableEl) {
        function playCrackSound() {
          withAudio(function (crackAudioCtx) {
            var now = crackAudioCtx.currentTime;

            // 低频重击
            var osc = crackAudioCtx.createOscillator();
            var gain = crackAudioCtx.createGain();
            osc.type = "sine";
            osc.frequency.setValueAtTime(135, now);
            osc.frequency.exponentialRampToValueAtTime(42, now + 0.24);
            gain.gain.setValueAtTime(0.48, now);
            gain.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
            osc.connect(gain);
            gain.connect(crackAudioCtx.destination);
            osc.start(now);
            osc.stop(now + 0.29);

            // 短促裂纹脆响
            var bufSize = Math.floor(crackAudioCtx.sampleRate * 0.16);
            var buf = crackAudioCtx.createBuffer(1, bufSize, crackAudioCtx.sampleRate);
            var data = buf.getChannelData(0);
            for (var i = 0; i < bufSize; i++) {
              data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / bufSize, 2.2);
            }
            var noise = crackAudioCtx.createBufferSource();
            noise.buffer = buf;
            var filter = crackAudioCtx.createBiquadFilter();
            filter.type = "bandpass";
            filter.frequency.value = 1400;
            filter.Q.value = 1.1;
            var nGain = crackAudioCtx.createGain();
            nGain.gain.setValueAtTime(0.34, now + 0.02);
            nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
            noise.connect(filter);
            filter.connect(nGain);
            nGain.connect(crackAudioCtx.destination);
            noise.start(now + 0.02);
          });
        }

        var healTimer = null;
        function triggerTable(e) {
          if (e) e.stopPropagation();
          playCrackSound();
          scene.classList.add("is-cracked");
          scene.classList.remove("is-quake");
          void scene.offsetWidth;
          scene.classList.add("is-quake");
          if (healTimer) window.clearTimeout(healTimer);
          healTimer = window.setTimeout(function () {
            scene.classList.remove("is-cracked");
            healTimer = null;
          }, 1800);
        }

        tableEl.addEventListener("click", triggerTable);
        tableEl.addEventListener("keydown", function (e) {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            triggerTable(e);
          }
        });
      }
    }

    // 初始状态：带 #room 时直接进屋（无封面闪回），否则播放封面敲门动画
    if (location.hash === "#room") {
      root.dataset.ready = "1";
      root.dataset.state = "room";
      window.requestAnimationFrame(function () {
        window.requestAnimationFrame(function () {
          delete root.dataset.instant;
        });
      });
    } else {
      startCover();
    }
  }

  function initDock() {
    var dock = document.querySelector("[data-hx-dock]");
    if (!dock || dock.dataset.hxBound) return;
    dock.dataset.hxBound = "1";

    var openBtn = dock.querySelector("[data-hx-dock-open]");
    var panel = dock.querySelector(".hx-dock-panel");
    var closeBtns = dock.querySelectorAll("[data-hx-dock-close]");

    function setOpen(open) {
      dock.classList.toggle("is-open", open);
      if (openBtn) openBtn.setAttribute("aria-expanded", open ? "true" : "false");
      if (panel) panel.setAttribute("aria-hidden", open ? "false" : "true");
    }

    if (openBtn) {
      openBtn.addEventListener("click", function () {
        setOpen(!dock.classList.contains("is-open"));
      });
    }
    closeBtns.forEach(function (btn) {
      btn.addEventListener("click", function () {
        setOpen(false);
      });
    });
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && dock.classList.contains("is-open")) {
        setOpen(false);
      }
    });
  }

  function initLock() {
    var box = document.querySelector("[data-hx-lock]");
    if (!box || box.dataset.hxBound) return;
    box.dataset.hxBound = "1";

    var cipherEl = box.querySelector("[data-hx-cipher]");
    var form = box.querySelector("[data-hx-lock-form]");
    var input = box.querySelector("[data-hx-lock-input]");
    var errEl = box.querySelector("[data-hx-lock-err]");
    var card = box.querySelector(".hx-lock-card");
    if (!cipherEl || !form || !input) return;

    var payload;
    try {
      payload = JSON.parse(cipherEl.textContent);
    } catch (e) {
      return;
    }

    function b64ToBytes(b64) {
      var bin = window.atob(b64);
      var out = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return out;
    }

    async function decryptWith(pw) {
      var enc = new TextEncoder();
      var baseKey = await window.crypto.subtle.importKey(
        "raw",
        enc.encode(pw),
        { name: "PBKDF2" },
        false,
        ["deriveKey"]
      );
      var aesKey = await window.crypto.subtle.deriveKey(
        {
          name: "PBKDF2",
          salt: b64ToBytes(payload.salt),
          iterations: payload.iter || 100000,
          hash: "SHA-256",
        },
        baseKey,
        { name: "AES-GCM", length: 256 },
        false,
        ["decrypt"]
      );
      var plainBuf = await window.crypto.subtle.decrypt(
        { name: "AES-GCM", iv: b64ToBytes(payload.iv) },
        aesKey,
        b64ToBytes(payload.ct)
      );
      return new TextDecoder().decode(plainBuf);
    }

    function mountUnlocked(html) {
      var parent = box.parentNode;
      var frag = document.createRange().createContextualFragment(html);
      box.replaceWith(frag);
      var bar = document.querySelector(".hx-page-bar");
      if (bar && !bar.querySelector(".hx-relock-btn")) {
        var btn = document.createElement("button");
        btn.type = "button";
        btn.className = "hx-relock-btn";
        btn.textContent = "lock";
        btn.addEventListener("click", function () {
          window.location.reload();
        });
        bar.appendChild(btn);
      }
      // 离开页面或通过浏览器前进/后退缓存返回时自动重新落锁
      if (!window.__hxStRelockBound) {
        window.__hxStRelockBound = true;
        window.addEventListener("pageshow", function (ev) {
          if (ev.persisted) window.location.reload();
        });
      }
      if (parent && location.pathname.indexOf("self-talking") !== -1) {
        initDiary(parent);
      }
    }

    async function tryUnlock(pw, silent) {
      if (!window.crypto || !window.crypto.subtle) {
        if (errEl) errEl.textContent = "requires https or localhost to decrypt";
        return;
      }
      var submitBtn = form.querySelector("button[type='submit']");
      if (submitBtn) submitBtn.disabled = true;
      try {
        var html = await decryptWith(pw);
        mountUnlocked(html);
      } catch (e) {
        if (!silent) {
          if (errEl) errEl.textContent = "wrong password";
          if (card) {
            card.classList.remove("is-shake");
            void card.offsetWidth;
            card.classList.add("is-shake");
          }
          input.select();
        }
      } finally {
        if (submitBtn) submitBtn.disabled = false;
      }
    }

    form.addEventListener("submit", function (e) {
      e.preventDefault();
      if (errEl) errEl.textContent = "";
      tryUnlock(input.value, false);
    });

    // 清除历史缓存，每次进入 Self-talking 都保持落锁并要求重新输入密码
    try { sessionStorage.removeItem("hx-st-pw"); } catch (e) {}
    input.focus();
  }

  function initDiary(articleEl) {
    if (!articleEl || articleEl.dataset.hxDiaryBound) return;
    articleEl.dataset.hxDiaryBound = "1";

    var DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    var PRESET_MOODS = ["🌙 night", "☀️ sunny", "☁️ cloudy", "🌧️ rainy", "✨ spark", "💭 thoughts", "☕ chill"];
    var DRAFT_KEY = "hx-diary-drafts";

    function weekdayOf(dateStr) {
      var m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec((dateStr || "").trim());
      if (!m) return "";
      var d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
      return isNaN(d.getTime()) ? "" : DAYS[d.getDay()];
    }

    function todayStr() {
      var d = new Date();
      var mm = String(d.getMonth() + 1).padStart(2, "0");
      var dd = String(d.getDate()).padStart(2, "0");
      return d.getFullYear() + "-" + mm + "-" + dd;
    }

    function escHtml(s) {
      return String(s)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
    }

    function textToHtml(txt) {
      return txt
        .trim()
        .split(/\n{2,}/)
        .map(function (p) {
          return "<p>" + escHtml(p).replace(/\n/g, "<br>") + "</p>";
        })
        .join("");
    }

    function copyText(str, btn) {
      function done() {
        if (!btn) return;
        var orig = btn.textContent;
        btn.textContent = "copied!";
        window.setTimeout(function () { btn.textContent = orig; }, 1300);
      }
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(str).then(done).catch(fallback);
      } else {
        fallback();
      }
      function fallback() {
        var ta = document.createElement("textarea");
        ta.value = str;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        try { document.execCommand("copy"); } catch (e) {}
        ta.remove();
        done();
      }
    }

    // 解析解密后的 Markdown HTML（以 h2 作为每篇日记分割）
    var staticEntries = [];
    var toRemove = [];
    var children = Array.prototype.slice.call(articleEl.children);
    var current = null;
    children.forEach(function (el) {
      if (el.id === "__skip" || el.classList.contains("hx-page-bar")) return;
      toRemove.push(el);
      if (el.tagName === "H1") return;
      if (el.tagName === "H2") {
        var clone = el.cloneNode(true);
        clone.querySelectorAll(".headerlink").forEach(function (a) { a.remove(); });
        var raw = clone.textContent.trim();
        var parts = raw.split("|");
        var dateStr = parts[0].trim();
        var mood = parts.length > 1 ? parts.slice(1).join("|").trim() : "";
        current = {
          id: "md-" + staticEntries.length,
          date: dateStr,
          weekday: weekdayOf(dateStr),
          mood: mood,
          html: "",
          text: dateStr + " " + mood,
          isDraft: false,
        };
        staticEntries.push(current);
      } else if (current) {
        current.html += el.outerHTML;
        current.text += " " + el.textContent;
      }
    });
    toRemove.forEach(function (el) { el.remove(); });

    function loadDrafts() {
      try {
        var raw = localStorage.getItem(DRAFT_KEY);
        var arr = raw ? JSON.parse(raw) : [];
        return Array.isArray(arr) ? arr : [];
      } catch (e) {
        return [];
      }
    }

    function saveDrafts(arr) {
      try { localStorage.setItem(DRAFT_KEY, JSON.stringify(arr)); } catch (e) {}
    }

    var drafts = loadDrafts();
    var activeMood = "all";
    var searchQuery = "";
    var selectedMood = PRESET_MOODS[0];

    var root = document.createElement("div");
    root.className = "hx-diary";
    root.innerHTML =
      '<div class="hx-diary-head">' +
        '<div class="hx-diary-title-wrap">' +
          '<h1 class="hx-diary-title">Self-talking</h1>' +
          '<span class="hx-diary-count" data-hx-count></span>' +
        '</div>' +
        '<div class="hx-diary-actions">' +
          '<input class="hx-diary-search" type="search" data-hx-diary-search placeholder="search diary..." aria-label="search diary">' +
          '<button class="hx-diary-write-btn" type="button" data-hx-write-toggle>+ write</button>' +
        '</div>' +
      '</div>' +
      '<div class="hx-diary-moods" data-hx-moods></div>' +
      '<div class="hx-diary-composer" data-hx-composer hidden>' +
        '<div class="hx-comp-row">' +
          '<input class="hx-comp-date" type="date" data-hx-comp-date value="' + todayStr() + '" aria-label="diary date">' +
          '<div class="hx-comp-moods" data-hx-comp-moods></div>' +
        '</div>' +
        '<textarea class="hx-comp-text" data-hx-comp-text rows="5" placeholder="write something quiet..."></textarea>' +
        '<div class="hx-comp-sync" data-hx-sync-box hidden>' +
          '<input class="hx-comp-sync-in" type="text" data-hx-gh-repo placeholder="GitHub repo (e.g. name/hesychos)">' +
          '<input class="hx-comp-sync-in" type="password" data-hx-gh-token placeholder="GitHub token (stored only in this browser)">' +
          '<button class="hx-comp-btn" type="button" data-hx-gh-save>save config</button>' +
        '</div>' +
        '<div class="hx-comp-foot">' +
          '<span class="hx-comp-hint" data-hx-comp-hint>checking sync...</span>' +
          '<div class="hx-comp-btns">' +
            '<button class="hx-comp-btn" type="button" data-hx-sync-toggle hidden>github sync</button>' +
            '<button class="hx-comp-btn" type="button" data-hx-save-draft>draft</button>' +
            '<button class="hx-comp-btn hx-comp-btn--primary" type="button" data-hx-publish>publish</button>' +
          '</div>' +
        '</div>' +
      '</div>' +
      '<div class="hx-diary-timeline" data-hx-timeline></div>';

    articleEl.appendChild(root);

    var countEl = root.querySelector("[data-hx-count]");
    var searchInput = root.querySelector("[data-hx-diary-search]");
    var writeToggle = root.querySelector("[data-hx-write-toggle]");
    var moodsBar = root.querySelector("[data-hx-moods]");
    var composer = root.querySelector("[data-hx-composer]");
    var compDate = root.querySelector("[data-hx-comp-date]");
    var compMoods = root.querySelector("[data-hx-comp-moods]");
    var compText = root.querySelector("[data-hx-comp-text]");
    var compHint = root.querySelector("[data-hx-comp-hint]");
    var syncBox = root.querySelector("[data-hx-sync-box]");
    var syncToggle = root.querySelector("[data-hx-sync-toggle]");
    var ghRepoIn = root.querySelector("[data-hx-gh-repo]");
    var ghTokenIn = root.querySelector("[data-hx-gh-token]");
    var ghSaveBtn = root.querySelector("[data-hx-gh-save]");
    var publishBtn = root.querySelector("[data-hx-publish]");
    var saveDraftBtn = root.querySelector("[data-hx-save-draft]");
    var timeline = root.querySelector("[data-hx-timeline]");

    var GH_KEY = "hx-diary-gh";
    var localServerReady = false;

    function loadGhCfg() {
      try {
        var raw = localStorage.getItem(GH_KEY);
        return raw ? JSON.parse(raw) : { repo: "", token: "" };
      } catch (e) {
        return { repo: "", token: "" };
      }
    }

    function updateSyncHint(msg) {
      if (msg) {
        compHint.textContent = msg;
        return;
      }
      if (localServerReady) {
        compHint.textContent = "local auto-save ready — writes Markdown & encrypts automatically";
        syncToggle.hidden = true;
      } else {
        var cfg = loadGhCfg();
        syncToggle.hidden = false;
        if (cfg.repo && cfg.token) {
          compHint.textContent = "GitHub auto-sync ready (" + cfg.repo + ")";
        } else {
          compHint.textContent = "click 'github sync' to enable online auto-publish, or save draft";
        }
      }
    }

    // 检测本地自动保存服务是否在线
    fetch("/api/diary/status", { cache: "no-store" })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) {
        if (d && d.ok && d.mode === "local") localServerReady = true;
        updateSyncHint();
      })
      .catch(function () {
        updateSyncHint();
      });

    syncToggle.addEventListener("click", function () {
      var cfg = loadGhCfg();
      ghRepoIn.value = cfg.repo || "";
      ghTokenIn.value = cfg.token || "";
      syncBox.hidden = !syncBox.hidden;
    });

    ghSaveBtn.addEventListener("click", function () {
      var cfg = { repo: ghRepoIn.value.trim(), token: ghTokenIn.value.trim() };
      try { localStorage.setItem(GH_KEY, JSON.stringify(cfg)); } catch (e) {}
      syncBox.hidden = true;
      updateSyncHint();
    });

    function utf8ToB64(str) {
      var bytes = new TextEncoder().encode(str);
      var bin = "";
      for (var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
      return window.btoa(bin);
    }

    function b64ToUtf8(b64) {
      var bin = window.atob(b64.replace(/\s/g, ""));
      var bytes = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return new TextDecoder().decode(bytes);
    }

    function prependMdText(src, entryMd) {
      var lines = src.split(/\r?\n/);
      if (lines.length && /^\s*#\s+/.test(lines[0])) {
        var head = lines[0];
        var rest = lines.slice(1).join("\n").replace(/^\n+/, "");
        return rest ? head + "\n\n" + entryMd + "\n" + rest : head + "\n\n" + entryMd;
      }
      var body = src.replace(/^\n+/, "");
      return body ? "# Self-talking\n\n" + entryMd + "\n" + body : "# Self-talking\n\n" + entryMd;
    }

    async function publishEntry(dateStr, mood, body) {
      if (localServerReady) {
        var res = await fetch("/api/diary", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ date: dateStr, mood: mood, body: body }),
        });
        var data = await res.json();
        if (!res.ok || !data.ok) throw new Error(data.error || "local save failed");
        return "saved & encrypted!";
      }

      var cfg = loadGhCfg();
      if (!cfg.repo || !cfg.token) {
        syncBox.hidden = false;
        throw new Error("please configure GitHub repo & token first");
      }
      var apiUrl = "https://api.github.com/repos/" + cfg.repo + "/contents/docs/self-talking/index.md";
      var headers = {
        Authorization: "Bearer " + cfg.token,
        Accept: "application/vnd.github+json",
      };
      var getRes = await fetch(apiUrl, { headers: headers });
      if (!getRes.ok) throw new Error("GitHub read failed (" + getRes.status + ")");
      var fileObj = await getRes.json();
      var oldText = b64ToUtf8(fileObj.content || "");
      var newText = prependMdText(oldText, buildMarkdown(dateStr, mood, body));

      var putRes = await fetch(apiUrl, {
        method: "PUT",
        headers: Object.assign({ "Content-Type": "application/json" }, headers),
        body: JSON.stringify({
          message: "diary: " + dateStr,
          content: utf8ToB64(newText),
          sha: fileObj.sha,
        }),
      });
      if (!putRes.ok) throw new Error("GitHub commit failed (" + putRes.status + ")");
      return "synced to GitHub! deploying...";
    }

    // 渲染写日记面板里的心情选项
    PRESET_MOODS.forEach(function (m) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "hx-mood-chip" + (m === selectedMood ? " is-active" : "");
      b.textContent = m;
      b.addEventListener("click", function () {
        selectedMood = m;
        compMoods.querySelectorAll(".hx-mood-chip").forEach(function (x) {
          x.classList.toggle("is-active", x === b);
        });
      });
      compMoods.appendChild(b);
    });

    function buildMarkdown(dateStr, mood, text) {
      var header = "## " + (dateStr || todayStr()) + (mood ? " | " + mood : "");
      return header + "\n\n" + text.trim() + "\n";
    }

    function allEntries() {
      var list = drafts.map(function (d) {
        return {
          id: d.id,
          date: d.date,
          weekday: weekdayOf(d.date),
          mood: d.mood || "",
          html: textToHtml(d.body || ""),
          rawBody: d.body || "",
          text: (d.date || "") + " " + (d.mood || "") + " " + (d.body || ""),
          isDraft: true,
        };
      }).concat(staticEntries);
      list.sort(function (a, b) {
        return (b.date || "").localeCompare(a.date || "");
      });
      return list;
    }

    function renderMoods(entries) {
      var seen = [];
      entries.forEach(function (e) {
        if (e.mood && seen.indexOf(e.mood) === -1) seen.push(e.mood);
      });
      if (activeMood !== "all" && seen.indexOf(activeMood) === -1) activeMood = "all";
      moodsBar.innerHTML = "";
      ["all"].concat(seen).forEach(function (m) {
        var b = document.createElement("button");
        b.type = "button";
        b.className = "hx-mood-pill" + (m === activeMood ? " is-active" : "");
        b.textContent = m;
        b.addEventListener("click", function () {
          activeMood = m;
          render();
        });
        moodsBar.appendChild(b);
      });
    }

    function render() {
      var entries = allEntries();
      renderMoods(entries);
      var q = searchQuery.trim().toLowerCase();
      var filtered = entries.filter(function (e) {
        if (activeMood !== "all" && e.mood !== activeMood) return false;
        if (q && e.text.toLowerCase().indexOf(q) === -1) return false;
        return true;
      });
      countEl.textContent = filtered.length + (filtered.length === 1 ? " entry" : " entries");
      timeline.innerHTML = "";

      if (!filtered.length) {
        timeline.innerHTML = '<p class="hx-diary-empty">no diary entries match.</p>';
        return;
      }

      filtered.forEach(function (e) {
        var card = document.createElement("article");
        card.className = "hx-diary-card" + (e.isDraft ? " is-draft" : "");
        var metaHtml =
          '<div class="hx-diary-meta">' +
            '<span class="hx-diary-date">' + escHtml(e.date) + '</span>' +
            (e.weekday ? '<span class="hx-diary-day">' + escHtml(e.weekday) + '</span>' : '') +
            (e.mood ? '<span class="hx-diary-mood">' + escHtml(e.mood) + '</span>' : '') +
            (e.isDraft ? '<span class="hx-diary-badge">draft</span>' : '') +
          '</div>';
        var draftTools = e.isDraft
          ? '<div class="hx-draft-tools">' +
              '<button type="button" class="hx-mini-btn" data-hx-draft-copy>copy md</button>' +
              '<button type="button" class="hx-mini-btn hx-mini-btn--del" data-hx-draft-del>delete</button>' +
            '</div>'
          : "";
        card.innerHTML =
          '<div class="hx-diary-card-top">' + metaHtml + draftTools + '</div>' +
          '<div class="hx-diary-body">' + e.html + '</div>';

        if (e.isDraft) {
          var cBtn = card.querySelector("[data-hx-draft-copy]");
          var dBtn = card.querySelector("[data-hx-draft-del]");
          if (cBtn) {
            cBtn.addEventListener("click", function () {
              copyText(buildMarkdown(e.date, e.mood, e.rawBody), cBtn);
            });
          }
          if (dBtn) {
            dBtn.addEventListener("click", function () {
              drafts = drafts.filter(function (d) { return d.id !== e.id; });
              saveDrafts(drafts);
              render();
            });
          }
        }
        timeline.appendChild(card);
      });
    }

    writeToggle.addEventListener("click", function () {
      var willOpen = composer.hidden;
      composer.hidden = !willOpen;
      writeToggle.textContent = willOpen ? "close" : "+ write";
      if (willOpen) compText.focus();
    });

    searchInput.addEventListener("input", function () {
      searchQuery = searchInput.value;
      render();
    });

    publishBtn.addEventListener("click", async function () {
      var body = compText.value.trim();
      var dateStr = compDate.value || todayStr();
      if (!body) { compText.focus(); return; }
      publishBtn.disabled = true;
      publishBtn.textContent = "saving...";
      updateSyncHint("writing to Markdown & encrypting...");
      try {
        var msg = await publishEntry(dateStr, selectedMood, body);
        staticEntries.unshift({
          id: "pub-" + Date.now(),
          date: dateStr,
          weekday: weekdayOf(dateStr),
          mood: selectedMood,
          html: textToHtml(body),
          text: dateStr + " " + selectedMood + " " + body,
          isDraft: false,
        });
        compText.value = "";
        composer.hidden = true;
        writeToggle.textContent = "+ write";
        updateSyncHint(msg);
        render();
      } catch (err) {
        updateSyncHint("error: " + (err && err.message ? err.message : "save failed"));
      } finally {
        publishBtn.disabled = false;
        publishBtn.textContent = "publish";
      }
    });

    saveDraftBtn.addEventListener("click", function () {
      var body = compText.value.trim();
      if (!body) { compText.focus(); return; }
      drafts.unshift({
        id: "draft-" + Date.now(),
        date: compDate.value || todayStr(),
        mood: selectedMood,
        body: body,
      });
      saveDrafts(drafts);
      compText.value = "";
      composer.hidden = true;
      writeToggle.textContent = "+ write";
      render();
    });

    render();
  }

  function initWordCloud() {
    var wraps = document.querySelectorAll("[data-hx-wordcloud]");
    wraps.forEach(function (wrap) {
      if (wrap.dataset.hxBound) return;
      wrap.dataset.hxBound = "1";
      var dataEl = wrap.querySelector("[data-hx-cloud-data]");
      if (!dataEl) return;
      var items = [];
      try { items = JSON.parse(dataEl.textContent) || []; } catch (e) {}

      if (!items.length) {
        wrap.innerHTML =
          '<div class="hx-cloud-empty">' +
            '<svg class="hx-cloud-svg" viewBox="0 0 84 52" width="66" height="40" aria-hidden="true">' +
              '<path d="M22 42 H62 C70 42 75 36 74 29 C73 23 68 19 61 20 C59 11 50 6 40 8 C32 9 26 15 25 22 C17 21 11 27 11 33 C11 38 16 42 22 42 Z"/>' +
            '</svg>' +
            '<p class="hx-cloud-empty-title">word cloud</p>' +
            '<p class="hx-cloud-empty-sub">往这个小栏目里添加笔记后，关键词会自动在这里长成一朵词云~</p>' +
          '</div>';
        return;
      }

      var maxC = items[0].c || 1;
      var minC = items[items.length - 1].c || 1;
      var span = Math.max(maxC - minC, 1);

      // 将大词排在中间、小词自然环绕四周（确定性分布）
      var ordered = [];
      items.forEach(function (it, idx) {
        if (idx % 2 === 0) ordered.push(it);
        else ordered.unshift(it);
      });

      var board = document.createElement("div");
      board.className = "hx-cloud-board";
      ordered.forEach(function (it, idx) {
        var ratio = (it.c - minC) / span;
        var size = (0.98 + ratio * 1.15).toFixed(2);
        var tilts = [-3.2, 2.4, -1.8, 3.0, -2.5, 1.5, 0];
        var deg = tilts[(idx * 3 + it.w.length) % tilts.length];
        var isTop = ratio >= 0.65;
        var el = document.createElement(it.href ? "a" : "span");
        el.className = "hx-cloud-word" + (isTop ? " is-top" : "");
        if (it.href) el.href = it.href;
        el.textContent = it.w;
        el.title = it.w + " × " + it.c;
        el.style.fontSize = size + "rem";
        el.style.setProperty("--hx-rot", deg + "deg");
        board.appendChild(el);
      });

      wrap.innerHTML =
        '<div class="hx-cloud-head"><span>word cloud</span></div>';
      wrap.appendChild(board);
    });
  }

  function initMobileNav() {
    var nav = document.querySelector(".md-nav--primary");
    if (nav && !nav.dataset.hxMobileNavBound) {
      nav.dataset.hxMobileNavBound = "1";

      // 手机端抽屉顶部：点击小屋图标或 Hesychos，返回首页房子外观
      var drawerTitle = nav.querySelector('label.md-nav__title[for="__drawer"]');
      if (drawerTitle) {
        var logoLink = drawerTitle.querySelector("a.md-logo");
        if (logoLink) {
          drawerTitle.style.cursor = "pointer";
          drawerTitle.addEventListener("click", function (e) {
            if (e.target && e.target.closest && e.target.closest("a.md-logo")) return;
            e.preventDefault();
            window.location.href = logoLink.href.split("#")[0];
          });
        }
      }

      // 桌面端左侧栏 & 手机端抽屉里的 Home：直接返回房子内部（#room）
      var topLinks = nav.querySelectorAll(":scope > .md-nav__list > .md-nav__item > a.md-nav__link");
      topLinks.forEach(function (a) {
        if ((a.textContent || "").trim().toLowerCase() === "home") {
          var base = a.getAttribute("href") || "./";
          a.setAttribute("href", base.split("#")[0] + "#room");
        }
      });
    }

    // 桌面端顶部页眉里的 Hesychos 标题：点击也返回首页房子外观（与左侧小屋图标一致）
    var headerLogo = document.querySelector(".md-header a.md-logo");
    var headerTitle = document.querySelector(".md-header__title");
    if (headerLogo && headerTitle && !headerTitle.dataset.hxHomeBound) {
      headerTitle.dataset.hxHomeBound = "1";
      headerTitle.style.cursor = "pointer";
      headerTitle.addEventListener("click", function () {
        window.location.href = headerLogo.href.split("#")[0];
      });
    }
  }

  function initAll() {
    initHome();
    initDock();
    initLock();
    initWordCloud();
    initMobileNav();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initAll);
  } else {
    initAll();
  }
})();
