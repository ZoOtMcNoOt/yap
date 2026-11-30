import AVFoundation
import Darwin
import Foundation

struct RecorderError: LocalizedError {
    let reason: String
    var errorDescription: String? { reason }
}

guard CommandLine.arguments.count == 2 else {
    throw RecorderError(reason: "Expected an output WAV path")
}
let url = URL(fileURLWithPath: CommandLine.arguments[1])
let settings: [String: Any] = [
    AVFormatIDKey: kAudioFormatLinearPCM,
    AVSampleRateKey: 16000,
    AVNumberOfChannelsKey: 1,
    AVLinearPCMBitDepthKey: 16,
    AVLinearPCMIsFloatKey: false,
    AVLinearPCMIsBigEndianKey: false
]
let recorder = try AVAudioRecorder(url: url, settings: settings)
guard recorder.prepareToRecord(), recorder.record() else {
    throw RecorderError(reason: "AVFoundation could not start recording the virtual input")
}
defer { recorder.stop() }
let deadline = ProcessInfo.processInfo.systemUptime + 8
while recorder.currentTime < 0.125, ProcessInfo.processInfo.systemUptime < deadline {
    RunLoop.current.run(until: Date(timeIntervalSinceNow: 0.025))
}
guard recorder.isRecording, recorder.currentTime >= 0.125 else {
    throw RecorderError(reason: "AVFoundation did not receive virtual input")
}
print("ready")
fflush(stdout)
_ = readLine()
