import Foundation
import AVFoundation
import Capacitor

/**
 * Plays MoveAU's spoken guidance so that other audio — music, a podcast, a
 * YouTube video — ducks (drops in volume for a moment and then comes back)
 * instead of being stopped, the way a car's navigation app behaves.
 *
 * `duck` puts the app's shared audio session into a mode that ducks others and
 * mixes with them; `unduck` ends it and tells the system, so the other app
 * returns to full volume by itself. `play` plays an MP3 (handed over as base64)
 * through that session; `stop` ends it early. The audio bytes come from the web
 * layer for this one announcement and are not stored or sent anywhere.
 */
@objc(SpokenAudioPlugin)
public class SpokenAudioPlugin: CAPPlugin, CAPBridgedPlugin, AVAudioPlayerDelegate {
    public let identifier = "SpokenAudioPlugin"
    public let jsName = "SpokenAudio"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "duck", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "unduck", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "play", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stop", returnType: CAPPluginReturnPromise)
    ]

    private var player: AVAudioPlayer?
    private var playCall: CAPPluginCall?

    @objc func duck(_ call: CAPPluginCall) {
        do {
            let session = AVAudioSession.sharedInstance()
            // Mix with music while ducking it; pause only other spoken audio (a podcast), the way navigation prompts do.
            try session.setCategory(.playback, mode: .spokenAudio, options: [.duckOthers, .interruptSpokenAudioAndMixWithOthers])
            try session.setActive(true)
            call.resolve()
        } catch {
            call.reject("Could not lower other audio: \(error.localizedDescription)")
        }
    }

    @objc func unduck(_ call: CAPPluginCall) {
        do {
            // notifyOthersOnDeactivation lets the paused or ducked app come back by itself.
            try AVAudioSession.sharedInstance().setActive(false, options: [.notifyOthersOnDeactivation])
            call.resolve()
        } catch {
            call.reject("Could not restore other audio: \(error.localizedDescription)")
        }
    }

    @objc func play(_ call: CAPPluginCall) {
        guard let base64 = call.getString("data"), let data = Data(base64Encoded: base64) else {
            call.reject("There was no audio to play.")
            return
        }
        DispatchQueue.main.async {
            // End any clip still playing, resolving its call cleanly first.
            self.player?.stop()
            self.player = nil
            self.finishPlayCall(resolved: true)
            do {
                let player = try AVAudioPlayer(data: data)
                player.delegate = self
                self.player = player
                self.playCall = call
                if !player.play() {
                    self.player = nil
                    self.playCall = nil
                    call.reject("The announcement could not play.")
                }
            } catch {
                self.playCall = nil
                call.reject("The announcement could not play: \(error.localizedDescription)")
            }
        }
    }

    @objc func stop(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.player?.stop()
            self.player = nil
            self.finishPlayCall(resolved: true)
            call.resolve()
        }
    }

    public func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully flag: Bool) {
        self.player = nil
        finishPlayCall(resolved: flag)
    }

    private func finishPlayCall(resolved: Bool) {
        guard let call = playCall else { return }
        playCall = nil
        if resolved {
            call.resolve()
        } else {
            call.reject("The announcement stopped before it finished.")
        }
    }
}
